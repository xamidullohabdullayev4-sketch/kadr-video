# Kadr — bepul AI video studiya

Matndan yoki rasmdan bepul AI video yaratadigan sayt. Kamera harakatlari (Zoom, Orbit, Dolly, FPV dron va boshqalar) bor.

Videolarni ochiq modellar yaratadi, ular Hugging Face'ning bepul serverlarida (ZeroGPU) ishlaydi:

- **Matndan video:** [LTX-Video](https://github.com/Lightricks/LTX-Video) (`Lightricks/ltx-video-distilled`)
- **Rasmdan video:** [Wan 2.2](https://github.com/Wan-Video/Wan2.2) (`zerogpu-aoti/wan2-2-fp8da-aoti-faster`), u band bo'lsa LTX-Video

## Cheklovlar

- Bepul GPU limiti kichik: tokensiz kuniga bir necha video yaratiladi. ⚙ Sozlamalarda o'zingizning Hugging Face tokeningizni (turi **Read**) qo'ysangiz, limit oshadi. Token faqat brauzeringizda saqlanadi.
- Videolar brauzeringizda (IndexedDB) saqlanadi, boshqa qurilmada ko'rinmaydi.

## Ishga tushirish

Oddiy statik sayt: `index.html`, `style.css`, `app.js`. Uni GitHub Pages'da yoki istalgan statik hostingda ochish mumkin.
