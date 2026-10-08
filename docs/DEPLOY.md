# Oracle Cloud Always Free'ye kurulum

Hedef: arkadaşınla internet üzerinden oynamak. Sunucu tek bir Node süreci; hem oyunu
(HTML/JS) hem WebSocket'i aynı porttan sunar.

## 1. VM oluştur (senin yapman gereken)

1. cloud.oracle.com → hesap aç (kredi kartı doğrulama ister, Always Free için ücret çekilmez).
   **Home region** seçimi kalıcıdır; oyuncularına en yakın bölgeyi seç (Türkiye için: Frankfurt
   `eu-frankfurt-1`, ya da Marseille/Milano/Amsterdam; ping ~40-60 ms).
2. Compute → Instances → Create instance
   - Image: **Ubuntu 22.04 veya 24.04**
   - Shape: **Ampere → VM.Standard.A1.Flex**, 1 OCPU + 6 GB RAM yeter (free limit 4 OCPU / 24 GB).
   - SSH key: "Generate key pair" ile indir ya da kendi public key'ini yapıştır.
   - "Out of capacity" hatası alırsan: başka Availability Domain dene ya da birkaç saat sonra tekrar dene.
     (Bu Always Free A1'de çok yaygın.)
3. Port aç: Instance → Subnet → Security List → Add Ingress Rule:
   Source `0.0.0.0/0`, TCP, Destination port `8080`.
   (HTTPS'e geçince `80` ve `443` de.)

Not: Oracle, uzun süre neredeyse hiç CPU kullanmayan Always Free makineleri geri alabiliyor
("idle instance reclamation"). Hesabı Pay-As-You-Go'ya yükseltmek (free limitler içinde
kaldıkça yine ücretsiz) bunu engeller.

## 2. Sunucuyu kur (SSH ile bağlanıp)

```bash
ssh -i <indirdigin-key> ubuntu@<VM_IP>

# Node 22
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git

# Ubuntu image'ında Oracle'ın kendi iptables kuralları var; portu orada da aç
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 8080 -j ACCEPT
sudo netfilter-persistent save

# Kod
git clone https://github.com/hbaklan943/html5-game-web.git
cd html5-game-web
git checkout claude/practical-edison-m23lga
npm ci --omit=dev

# Servis olarak çalıştır (reboot'ta otomatik başlar, çökerse yeniden başlar)
sudo cp deploy/fight.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now fight
```

Oyna: `http://<VM_IP>:8080/?room=ABC`

Güncelleme: `cd ~/html5-game-web && git pull && npm ci --omit=dev && sudo systemctl restart fight`
Log: `journalctl -u fight -f`

## 3. (Sonra) HTTPS

Sayfa `http://` ile açıldığı sürece gerek yok. Oyunu HTTPS bir sayfadan (örn. GitHub Pages)
sunmak istersen tarayıcı `wss://` ister; o zaman Caddy ile otomatik sertifika:

```bash
sudo apt-get install -y caddy
# /etc/caddy/Caddyfile  (domain yoksa ücretsiz: <VM_IP tireli>.sslip.io, örn 1-2-3-4.sslip.io)
#   oyun.ornek.com {
#       reverse_proxy localhost:8080
#   }
sudo systemctl reload caddy
```

ve 80/443 portlarını (Security List + iptables) aç.
