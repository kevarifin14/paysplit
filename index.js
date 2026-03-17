#!/usr/bin/env node
'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

// -- ANSI colors --
const c = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', cyan: '\x1b[36m', white: '\x1b[37m',
};

const HISTORY_FILE = path.join(__dirname, 'paysplit-history.json');

// -- Arg parsing --
function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      args[key] = (!next || next.startsWith('--')) ? true : (i++, next);
    } else {
      args._.push(argv[i]);
    }
  }
  return args;
}

// -- Parse recipients: "addr1:50,addr2:30,addr3:20" --
function parseRecipients(toStr, totalAmount) {
  const parts = toStr.split(',').map(s => s.trim()).filter(Boolean);
  const recipients = parts.map(p => {
    const [addr, val] = p.split(':');
    if (!addr || !val || isNaN(Number(val))) {
      console.error(`${c.red}Invalid recipient format: ${p}${c.reset}`);
      process.exit(1);
    }
    return { address: addr, value: Number(val) };
  });

  if (totalAmount) {
    // Percentage mode: values are percentages
    const pctSum = recipients.reduce((s, r) => s + r.value, 0);
    if (Math.abs(pctSum - 100) > 0.01) {
      console.error(`${c.red}Percentages must sum to 100 (got ${pctSum})${c.reset}`);
      process.exit(1);
    }
    return recipients.map(r => ({
      address: r.address,
      amount: +(totalAmount * r.value / 100).toFixed(6),
      pct: r.value,
    }));
  } else {
    // Fixed amount mode
    const total = recipients.reduce((s, r) => s + r.value, 0);
    return recipients.map(r => ({
      address: r.address,
      amount: r.value,
      pct: +((r.value / total) * 100).toFixed(2),
    }));
  }
}

// -- Check balance --
function checkBalance(wallet, token) {
  try {
    const out = execSync(
      `moonpay token balance list --wallet ${wallet} --chain solana --json`,
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const balances = JSON.parse(out);
    const entry = (Array.isArray(balances) ? balances : [balances])
      .find(b => (b.token || b.symbol || '').toUpperCase() === token.toUpperCase());
    return entry ? Number(entry.balance || entry.amount || 0) : 0;
  } catch (e) {
    console.error(`${c.yellow}Warning: could not fetch balance (${e.message})${c.reset}`);
    return null;
  }
}

// -- Execute a single transfer --
function transfer(wallet, token, toAddr, amount) {
  try {
    const out = execSync(
      `moonpay token transfer --wallet ${wallet} --chain solana --to ${toAddr} --token ${token} --amount ${amount} --json`,
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000 }
    );
    return { success: true, data: JSON.parse(out) };
  } catch (e) {
    return { success: false, error: e.message.split('\n')[0] };
  }
}

// -- Print preview table --
function printTable(recipients, token, total) {
  const addrW = Math.max(11, ...recipients.map(r => r.address.length)) + 2;
  const hr = c.dim + '-'.repeat(addrW + 28) + c.reset;
  console.log();
  console.log(`${c.bold}${c.cyan}  PaySplit Preview${c.reset}`);
  console.log(hr);
  console.log(
    `  ${'Recipient'.padEnd(addrW)}${'Amount'.padStart(12)}${'% of Total'.padStart(12)}`
  );
  console.log(hr);
  for (const r of recipients) {
    console.log(
      `  ${c.white}${r.address.padEnd(addrW)}${c.reset}` +
      `${c.green}${(r.amount + ' ' + token).padStart(12)}${c.reset}` +
      `${c.yellow}${(r.pct.toFixed(1) + '%').padStart(12)}${c.reset}`
    );
  }
  console.log(hr);
  console.log(
    `  ${'Total'.padEnd(addrW)}${c.bold}${c.green}${(total.toFixed(6) + ' ' + token).padStart(12)}${c.reset}`
  );
  console.log();
}

// -- Confirm prompt --
function confirm(msg) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${c.bold}${msg} (y/N): ${c.reset}`, answer => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'y');
    });
  });
}

// -- Save to history --
function saveHistory(entry) {
  let history = [];
  if (fs.existsSync(HISTORY_FILE)) {
    try { history = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch {}
  }
  history.push(entry);
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
}

// -- Show history --
function showHistory() {
  if (!fs.existsSync(HISTORY_FILE)) {
    console.log(`${c.dim}No split history found.${c.reset}`);
    return;
  }
  const history = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
  if (!history.length) { console.log(`${c.dim}No split history found.${c.reset}`); return; }
  for (const entry of history) {
    console.log(`\n${c.bold}${c.cyan}[${entry.date}]${c.reset} ${entry.token} from ${c.white}${entry.wallet}${c.reset}`);
    for (const r of entry.results) {
      const icon = r.success ? `${c.green}OK${c.reset}` : `${c.red}FAIL${c.reset}`;
      console.log(`  ${icon}  ${r.address}  ${r.amount} ${entry.token}`);
    }
    console.log(`  ${c.dim}Total sent: ${entry.totalSent} ${entry.token}${c.reset}`);
  }
  console.log();
}

// -- Main --
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];

  if (command === 'history') { showHistory(); return; }

  if (command !== 'split' && command !== 'preview') {
    console.log(`${c.bold}${c.cyan}PaySplit${c.reset} - split payments across wallets\n`);
    console.log('Usage:');
    console.log(`  node index.js split   --wallet NAME --token TOKEN [--amount TOTAL] --to addr1:val,addr2:val`);
    console.log(`  node index.js preview --wallet NAME --token TOKEN [--amount TOTAL] --to addr1:val,addr2:val`);
    console.log(`  node index.js history`);
    console.log(`\nExamples:`);
    console.log(`  node index.js split --wallet main --token USDC --amount 100 --to addr1:50,addr2:30,addr3:20`);
    console.log(`  node index.js split --wallet main --token SOL --to addr1:1.5,addr2:2.0`);
    return;
  }

  const { wallet, token, amount, to } = args;
  if (!wallet || !token || !to) {
    console.error(`${c.red}Missing required flags: --wallet, --token, --to${c.reset}`);
    process.exit(1);
  }

  const totalAmount = amount ? Number(amount) : null;
  const recipients = parseRecipients(to, totalAmount);
  const total = recipients.reduce((s, r) => s + r.amount, 0);

  // Check balance
  const balance = checkBalance(wallet, token);
  if (balance !== null) {
    console.log(`${c.dim}Wallet "${wallet}" balance: ${balance} ${token}${c.reset}`);
    if (balance < total) {
      console.error(`${c.red}Insufficient balance: need ${total} ${token}, have ${balance}${c.reset}`);
      process.exit(1);
    }
  }

  printTable(recipients, token, total);

  if (command === 'preview') {
    console.log(`${c.dim}Dry run complete. No transfers executed.${c.reset}`);
    return;
  }

  const ok = await confirm('Execute these transfers?');
  if (!ok) { console.log(`${c.yellow}Aborted.${c.reset}`); return; }

  // Execute transfers
  console.log(`\n${c.bold}Executing transfers...${c.reset}\n`);
  const results = [];
  let totalSent = 0;
  for (const r of recipients) {
    process.stdout.write(`  ${c.dim}Sending ${r.amount} ${token} to ${r.address}...${c.reset} `);
    const res = transfer(wallet, token, r.address, r.amount);
    if (res.success) {
      console.log(`${c.green}OK${c.reset}`);
      totalSent += r.amount;
    } else {
      console.log(`${c.red}FAIL${c.reset} ${c.dim}${res.error}${c.reset}`);
    }
    results.push({ address: r.address, amount: r.amount, success: res.success });
  }

  // Summary
  const successCount = results.filter(r => r.success).length;
  console.log(`\n${c.bold}Results:${c.reset}`);
  console.log(`  ${c.green}${successCount}/${results.length} transfers succeeded${c.reset}`);
  console.log(`  Total sent: ${c.bold}${totalSent.toFixed(6)} ${token}${c.reset}`);

  const newBalance = checkBalance(wallet, token);
  if (newBalance !== null) {
    console.log(`  Remaining balance: ${c.bold}${newBalance} ${token}${c.reset}`);
  }

  // Log
  saveHistory({
    date: new Date().toISOString(),
    wallet, token, total,
    results, totalSent: +totalSent.toFixed(6),
  });
  console.log(`${c.dim}Saved to history.${c.reset}\n`);
}

main().catch(e => { console.error(`${c.red}${e.message}${c.reset}`); process.exit(1); });
