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

## 2. Sunucuyu kur (tek komut)

**Bağlan** (Windows PowerShell; OpenSSH Windows 10/11'de hazır gelir):

```powershell
# indirdiğin private key'i taşı ve izinlerini daralt (yoksa ssh "UNPROTECTED PRIVATE KEY" der)
mkdir $HOME\.ssh -Force
move $HOME\Downloads\ssh-key-*.key $HOME\.ssh\oracle.key
icacls $HOME\.ssh\oracle.key /inheritance:r /grant:r "$($env:USERNAME):(R)"

ssh -i $HOME\.ssh\oracle.key ubuntu@<VM_IP>
```

**Kur** (sunucuda, bağlandıktan sonra):

```bash
git config --global credential.helper store
git clone https://github.com/hbaklan943/html5-game-web.git
bash html5-game-web/deploy/setup.sh
```

Repo private ise `git clone` kullanıcı adı ve parola sorar: kullanıcı adı GitHub adın, **parola
yerine bir token** gir (GitHub → Settings → Developer settings → Fine-grained tokens → Generate:
sadece bu repo, Permissions → Contents: **Read-only**). `credential.helper store` sayesinde bir daha
sormaz (token sunucuda düz metin saklanır; sadece okuma izni olduğu için risk düşük).

Script: Node 22'yi kurar, VM'in kendi güvenlik duvarında 8080'i açar, kodu çeker, oyunu
systemd servisi olarak başlatır (reboot'ta otomatik başlar, çökerse yeniden başlar) ve sonunda
açman gereken adresi yazar: `http://<VM_IP>:8080/?room=TEST`

**Güncelleme otomatik:** sunucu her dakika GitHub'daki `master`'ı kontrol eder, yeni commit
varsa çeker. Sadece istemci dosyaları değiştiyse sayfayı yenilemek yeter (süren maçlar kopmaz);
sunucu kodu değiştiyse oyun sunucusu yeniden başlatılır.
Elle güncellemek ya da kurulumu tazelemek için: `bash html5-game-web/deploy/setup.sh`

**Log:** `journalctl -u fight -f` · otomatik güncelleme: `journalctl -u fight-update -f`

## 3. HTTPS ve alan adı (ücretsiz: DuckDNS)

1. duckdns.org → GitHub/Google ile giriş → bir isim al (örn. `harunfight`) → "current ip"
   kutusuna sunucunun IP'sini yaz → **update ip**.
2. Oracle: Security List → Ingress Rules → iki kural daha: kaynak `0.0.0.0/0`, TCP, hedef port
   **80** ve **443** (8080'i eklediğin gibi).
3. Sunucuda:

```bash
DOMAIN=harunfight.duckdns.org bash html5-game-web/deploy/setup.sh
```

Script Caddy'yi kurar, Let's Encrypt sertifikasını otomatik alır (ve yeniler), VM güvenlik
duvarında 80/443'ü açar. Oyun: `https://harunfight.duckdns.org`. Alan adı hatırlanır, sonraki
çalıştırmalarda tekrar yazmak gerekmez. Eski `http://IP:8080` adresi de çalışmaya devam eder.

Log: `journalctl -u caddy -f` (sertifika sorunları burada görünür).
