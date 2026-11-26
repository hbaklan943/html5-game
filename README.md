# Fight!!!

Gun Mayhem tarzı 2D platform/dövüş oyunu. Fizik: planck.js, render: pixi.js.
Online multiplayer: authoritative Node.js sunucusu + client-side prediction.

## Çalıştırma (kendi bilgisayarında)

Gerekli: Node.js 18+ (önerilen 22).

```bash
npm install
npm start            # http://localhost:8080
```

Odalar 2-4 kişilik, herkes herkese karşı: canı biten elenir (izlemeye geçer), ayakta kalan
son oyuncu kazanır. Maç ortasında çıkan oyuncu elenmiş sayılır, maç diğerleri için sürer.

Açılışta menü gelir:
- **Hızlı oyun:** açık bir odaya katılır. İki kişi olunca 8 saniye daha oyuncu beklenir
  (oda 4 kişi dolarsa hemen), sonra 3 saniyelik geri sayımla başlar.
- **Oda kur:** 5 haneli bir kod üretir; lobideki "Davet linkini kopyala" ile arkadaşlarına at.
  En az iki kişiyle, odadaki herkes "Hazır"a basınca başlar. Başlamış maça katılınamaz.
- **Katıl:** kodu girip özel odaya katıl. Davet linki (`?room=KOD`) kodu kendiliğinden doldurur.
- **Aynı klavyede 2 kişi** (masaüstünde): sunucusuz local mod; doğrudan `?local` ile de açılır.

Maç sonunda odadaki herkes "Rövanş" derse yeni geri sayım başlar.

Kontroller (online): ok tuşları **veya** WASD; ateş: Shift / Space / J; aşağı tuşu: platformdan in.
Local: Kırmızı = oklar + Shift, Mavi = WASD + Space.

Ses: **M** tuşu ya da üstteki 🔊 butonu ile aç/kapat (tarayıcı hatırlar).

Telefon/tablet: ekranda butonlar çıkar (sol: ◀ ▶, sağ: ATEŞ, ▲ zıpla, ▼ aşağı). Birden fazla parmak
aynı anda çalışır, parmak ◀ ile ▶ arasında kaydırılabilir. Yatay tut; Android'de "Tam ekran"
butonu tarayıcı çubuklarını gizler. Masaüstünde butonları denemek için `?touch`.

### Gecikmeyi test etmek

Localhost'ta ping ~0 olduğu için netcode'u hissetmezsin. Yapay gecikme:

```bash
LAG_MS=150 JITTER_MS=20 npm start                 # macOS / Linux
$env:LAG_MS=150; $env:JITTER_MS=20; npm start      # Windows PowerShell
```

Oyunda **F3** (ya da URL'de `?debug`): FPS, ping, sunucudaki input kuyruğu (`srvQ`),
rakibin kaç ms geriden çizildiği (`interp`) ve tick hızı ayarı (`tick x1.00`).
`NET_DEBUG=1` sunucu logunda input kuyruğunun boşaldığı anları gösterir.
Tarayıcı konsolunda `__net.state` istemcinin ağ durumunu gösterir.
Zayıf cihazda `?res=0.5` daha düşük çözünürlükte render eder.

Not: sunucuyu Windows'ta çalıştırırken Node bir CPU çekirdeğinin bir kısmını kullanır;
Windows'un zamanlayıcısı ~15 ms adımla çalıştığı için tick'leri zamanında atabilmek
için kısa bekleme döngüsü kullanılıyor. Linux'ta (Oracle) bu olmaz.

### Testler

```bash
npm test
```

## Mimari

```
shared/sim.js        Oyun simülasyonu: fizik, kurallar. DOM/PIXI yok, sabit adım (TICK_RATE, 120 Hz).
                     Sabitler saniye cinsinden; tick hızı değişince oyunun hissi değişmez.
                     Hem tarayıcıda hem sunucuda aynı dosya çalışır.
shared/protocol.js   Mesaj formatı (JSON) ve snapshot encode/decode.
server/index.js      HTTP (statik dosyalar) + WebSocket + sabit adımlı oyun döngüsü + oda eşleştirme.
server/room.js       Bir maç: input kuyrukları, sim, her tick snapshot yayını.
client/main.js       Giriş noktası; ?local / online seçimi.
client/online.js     Prediction + reconciliation (kendi karakterin), interpolation (rakip), ghost mermiler.
client/local.js      Aynı klavyede 2 kişi.
client/view.js       Pixi render + kamera (sadece çizer, oyun mantığı yok).
client/hud.js        Can, durum yazısı, kazanan ekranı.
client/input.js      Klavye → input bitmask.
client/ui.js         Menü, lobi, geri sayım, maç sonu ekranları (DOM).
client/touch.js      Dokunmatik butonlar (klavyede sanal tuşlara basar, ayrı input yolu yok).
client/feedback.js   Oyun olayları (atış, isabet, zıplama, iniş, ölüm) → ses + görsel efekt.
client/sfx.js        Sesler, Web Audio ile kodda sentezlenir (dosya yok).
```

Akış: istemci her tick'te (ekran karesinden bağımsız, ~4 ms'lik zamanlayıcıyla) input'unu
numaralandırıp (`seq`) hemen gönderir ve aynı input'u kendi yerel sim'ine uygular (prediction).
Sunucu her tick her oyuncunun sıradaki input'unu işler, durumu yayınlar ve her oyuncu için
en son işlediği `seq`'i (ack) ve kuyruğunda kaç input beklediğini bildirir.
İstemci snapshot gelince kendi karakterini sunucu durumuna çeker, onaylanmamış input'ları
tekrar oynatır (reconciliation); küçük farklar görsel olarak yumuşatılır. Sunucu kuyruğu
hedeften uzunsa istemci tick hızını birkaç % yavaşlatır, kısaysa hızlandırır (time dilation),
böylece input'lar sunucuda gereksiz beklemez.
Rakip, ölçülen paket jitter'ı kadar geriden (yerel ağda birkaç ms) interpolasyonla çizilir;
snapshot gecikirse en fazla 50 ms ileri tahmin edilir.

Gecikme (ölçülen, localhost, 60 Hz ekran): kendi karakterin tuşa basıştan ~5 ms sonra,
rakibin ekranında ~17-33 ms sonra hareket eder (fark çoğunlukla ekranın kare süresi).

Canlı sunucu: **https://fight3.duckdns.org/**

Sunucuya kurulum: [docs/DEPLOY.md](docs/DEPLOY.md)
