# Fight!!!

2D platform dövüş oyunu. Fizik: planck.js · Render: pixi.js · Online: Node.js WebSocket sunucusu.

**Oyna → https://fight3.duckdns.org/**

---

## Özellikler

- **2–4 oyuncu online** ya da **aynı klavyede 2 kişi** (sunucu gerekmez)
- Authoritative sunucu + client-side prediction + interpolation
- Menü, lobi, geri sayım, maç sonu ve rövanş ekranları
- Ses efektleri (Web Audio, dosya yok; tamamen kodda sentezlenir)
- Dokunmatik kontroller (telefon/tablet)
- Hızlı oyun (açık odaya katıl) veya özel oda (davet linki)

---

## Oyna

| Mod | Nasıl |
|-----|-------|
| **Hızlı oyun** | `https://fight3.duckdns.org/` → Hızlı Oyun |
| **Özel oda** | Oda Kur → Davet linkini arkadaşına at |
| **Katıl** | Davet linkine tıkla ya da kodu gir |
| **Aynı klavyede** | Hızlı Oyun menüsünde "Aynı Klavyede" (masaüstü) |

Odalar 2–4 kişilik; herkes herkese karşı. Canı biten elenip izlemeye geçer, ayakta kalan son oyuncu kazanır. Maç ortasında çıkan oyuncu elenmiş sayılır. Maç sonunda herkes Rövanş derse yeni geri sayım başlar.

---

## Kontroller

| | Kırmızı (online) | Mavi (local) | Ortak (online) |
|---|---|---|---|
| Hareket | ← → veya A D | ← → | |
| Zıpla | ↑ veya W | ↑ | |
| Aşağı | ↓ veya S | ↓ | |
| Ateş | Shift / Space / J | Shift | |

Telefon: sol tarafta ◀ ▶, sağ tarafta ATEŞ / ▲ zıpla / ▼ aşağı (çok parmak destekli).  
Android'de "Tam Ekran" butonu tarayıcı çubuklarını gizler.  
Ses: **M** tuşu veya üstteki 🔊 butonu (tarayıcı tercihi hatırlar).  
Çıkış / duraklat: **Escape**.

---

## Yerel geliştirme

```bash
npm install
npm start        # → http://localhost:8080
```

Node.js 18+ gerekli (22 önerilir).

### Yapay gecikme ekle (netcode test)

```bash
# macOS / Linux
LAG_MS=150 JITTER_MS=20 npm start

# Windows PowerShell
$env:LAG_MS=150; $env:JITTER_MS=20; npm start
```

### Debug modu

URL'ye `?debug` ekle veya oyun içinde **F3**: FPS, ping, sunucu input kuyruğu (`srvQ`), interpolasyon gecikmesi ve tick hızı görünür.  
Tarayıcı konsolunda `__net.state` ağ durumunu, `__fx` efekt sistemini gösterir.  
Düşük cihaz: `?res=0.5` ile yarı çözünürlükte render et.

### Testler

```bash
npm test
```

---

## Mimari

```
shared/sim.js        Oyun simülasyonu: fizik, kurallar. DOM/PIXI yok, sabit adım (120 Hz).
                     Hem tarayıcıda hem sunucuda aynı dosya çalışır.
shared/protocol.js   Snapshot encode/decode, mesaj formatı (JSON).
server/index.js      HTTP (statik dosyalar) + WebSocket + oda eşleştirme + oyun döngüsü.
server/room.js       Bir maç: input kuyrukları, sim, her tick snapshot yayını.
client/main.js       Giriş noktası; menü, local/online seçimi.
client/online.js     Prediction + reconciliation (kendi karakter), interpolation (rakip).
client/local.js      Aynı klavyede 2 kişi.
client/view.js       Pixi render + kamera.
client/hud.js        Can barları, durum yazısı.
client/ui.js         Menü, lobi, geri sayım, maç sonu ekranları (DOM).
client/input.js      Klavye → input bitmask.
client/touch.js      Dokunmatik butonlar.
client/sfx.js        Ses sentezi (Web Audio).
client/feedback.js   Oyun olayları (atış, isabet, ölüm) → ses + görsel efekt.
```

### Netcode özeti

İstemci her tick'te (120 Hz, ekran karesinden bağımsız) input'unu numaralandırıp sunucuya gönderir ve aynı anda kendi yerel sim'ine uygular (prediction). Sunucu snapshot ile birlikte en son işlediği `seq`'i (ack) döndürür; istemci kendi sim'ini sunucu durumuna çekip onaylanmamış input'ları tekrar oynatır (reconciliation). Küçük farklar yumuşatılır, büyük farklar anında düzeltilir.

Rakip, ölçülen paket jitter'ı kadar geriden interpolasyonla çizilir; snapshot gecikirse en fazla 50 ms ileri tahmin edilir. Sunucu input kuyruğu hedeften uzunsa istemci tick hızını birkaç % yavaşlatır (time dilation).

Gecikme (localhost, 60 Hz ekran): kendi karakter tuşa basıştan ~5 ms sonra, rakibin ekranında ~17–33 ms sonra hareket eder.

---

## Sunucuya kurulum

Bkz. [docs/DEPLOY.md](docs/DEPLOY.md) — Oracle Cloud Always Free VM üzerine tek komutla kurulum, otomatik güncelleme ve HTTPS (DuckDNS + Caddy).
