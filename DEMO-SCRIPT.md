# WalletReceipt demo

English narration by Microsoft Edge TTS, en-US-AriaNeural. Running time is 87.3 seconds. The annotated master shows an actual browser session against the local Worker using the Meme basket public wallet. The local video build derives scene lengths and subtitle timing from the speech audio.

Market data throughout the demo is labeled **Powered by CoinGecko**.

## 01 / At the checkout

Open the app and select the first public wallet at the example counter.

> Here's a real Solana wallet with almost nine thousand dollars on paper. How much could you actually take out? Open Meme basket.

## 02 / The receipt

Follow the pointer from the paper value to the modeled proceeds and the difference.

> At the listed prices, the wallet is worth $8,971. WalletReceipt models $7,869 in USDC. That's about $1,102 left on paper.

## 03 / The source stamp

Point to the receipt's observation details and its live refresh control.

> The prices and pools come from CoinGecko. This receipt uses a dated snapshot, so anyone can check the same numbers. Use the refresh button for a fresh reading.

## 04 / Read the label

Open one of the wallet's holdings. Show the printed nutrition label and the liquidity grade.

> Open TWO, one of the wallet's smaller tokens. Its nutrition label gives it a D for liquidity health. Tap a row to see why.

## 05 / Issuer powers

Bring the authority row into view.

> This mint has given up the power to create more tokens. Its freeze authority is still active. The issuer can still freeze a token account.

## 06 / Try a sale size

Switch to mihao and move through its three modeled sale sizes.

> Switch to mihao. In its indexed pool, a $100 sale models about five cents back. At $5,000, it's still about five cents. The pool is that thin.

## 07 / Take it with you

Open the share preview and download its PNG.

> Take the label with you. The share image keeps the source and the observation time, so a friend can see exactly what you checked.

## Rebuild

Start the local Worker, then run these commands from the project root. FFmpeg with libass and ffprobe must be on the command path. The capture tool detects installed Edge and Chrome on Windows. On another system, set `WALLETRECEIPT_BROWSER` to a Chromium executable. Set `WALLETRECEIPT_URL` to use another local Worker port.

```sh
python -m pip install --target .local/media/python edge-tts==7.4.1
python -B scripts/media.py voice
node scripts/browser-check.mjs
node scripts/media-record.mjs
python -B scripts/media.py render
```

The final file is `docs/demo.mp4`. It includes burned-in English captions and an English subtitle track.

The narrated amounts are rounded to whole dollars from the bundled snapshot. If you replace it, update the narrated amounts before recording a new cut.
