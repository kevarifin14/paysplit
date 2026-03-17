# PaySplit

Split a payment across multiple wallets in one command. Zero dependencies -- uses the MoonPay CLI (`mp`) under the hood.

## Usage

### Split by percentage

```bash
node index.js split --wallet main --token USDC --amount 100 --to addr1:50,addr2:30,addr3:20
```

Sends 50 USDC to addr1, 30 USDC to addr2, 20 USDC to addr3.

### Split by fixed amount

```bash
node index.js split --wallet main --token SOL --to addr1:1.5,addr2:2.0
```

Sends exactly 1.5 SOL and 2.0 SOL. Total is derived from the sum.

### Preview (dry run)

```bash
node index.js preview --wallet main --token USDC --amount 100 --to addr1:50,addr2:30,addr3:20
```

Shows the transfer table without executing anything.

### History

```bash
node index.js history
```

Displays past splits from the local log file (`paysplit-history.json`).

## Requirements

- Node.js 18+
- MoonPay CLI installed and available as `moonpay` on PATH
