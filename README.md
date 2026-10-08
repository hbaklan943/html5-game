# Fight!!!

Gun Mayhem tarzı 2D platform/dövüş oyunu. Fizik: planck.js, render: pixi.js.
Online multiplayer: authoritative Node.js sunucusu + client-side prediction.

## Çalıştırma (kendi bilgisayarında)

Gerekli: Node.js 18+ (önerilen 22).

```bash
npm install
npm start            # http://localhost:8080
```

- `http://localhost:8080` → online, otomatik eşleşme (iki sekme aç, aynı odaya düşerler)
- `http://localhost:8080/?room=ABC` → özel oda; linki arkadaşına at
- `http://localhost:8080/?local` → eski mod: aynı klavyede iki kişi

Kontroller (online): ok tuşları **veya** WASD; ateş: Shift / Space / J; aşağı tuşu: platformdan in.
Local: Kırmızı = oklar + Shift, Mavi = WASD + Space.

### Gecikmeyi test etmek

Localhost'ta ping ~0 olduğu için netcode'u hissetmezsin. Yapay gecikme:

```bash
LAG_MS=150 JITTER_MS=20 npm start                 # macOS / Linux
$env:LAG_MS=150; $env:JITTER_MS=20; npm start      # Windows PowerShell
```

`NET_DEBUG=1` sunucu logunda input kuyruğunun boşaldığı anları gösterir.
Tarayıcı konsolunda `__net.state` istemcinin ağ durumunu gösterir (ping, bekleyen input, düzeltme miktarı).

### Testler

```bash
npm test
```

## Mimari

```
shared/sim.js        Oyun simülasyonu: fizik, kurallar. DOM/PIXI yok, sabit 60 Hz adım.
                     Hem tarayıcıda hem sunucuda aynı dosya çalışır.
shared/protocol.js   Mesaj formatı (JSON) ve snapshot encode/decode.
server/index.js      HTTP (statik dosyalar) + WebSocket + 60 Hz oyun döngüsü + oda eşleştirme.
server/room.js       Bir maç: input kuyrukları, sim, 30 Hz snapshot yayını.
client/main.js       Giriş noktası; ?local / online seçimi.
client/online.js     Prediction + reconciliation (kendi karakterin), interpolation (rakip), ghost mermiler.
client/local.js      Aynı klavyede 2 kişi.
client/view.js       Pixi render + kamera (sadece çizer, oyun mantığı yok).
client/hud.js        Can, durum yazısı, kazanan ekranı.
client/input.js      Klavye → input bitmask.
```

Akış: istemci her 60 Hz tick'te input'unu numaralandırıp (`seq`) gönderir ve aynı input'u
kendi yerel sim'ine hemen uygular (prediction). Sunucu her tick her oyuncunun sıradaki
input'unu işler, 30 Hz'de durum gönderir ve her oyuncu için en son işlediği `seq`'i (ack) bildirir.
İstemci snapshot gelince kendi karakterini sunucu durumuna çeker, onaylanmamış input'ları
tekrar oynatır (reconciliation); küçük farklar görsel olarak yumuşatılır.
Rakip 100 ms geriden, iki snapshot arasında interpolasyonla çizilir.

Sunucuya kurulum: [docs/DEPLOY.md](docs/DEPLOY.md)
