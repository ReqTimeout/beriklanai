# Viral Loops Implementation Templates

## Core Viral Loop Mechanic
```
USER CONVERSION → TRIGGER REFERRAL MESSAGE → USER SHARES → NEW USER → CONVERSION CREDITED
```

## Industry-Specific Templates

### 1. ForYourTrip Pariwisata (Travel/Bus Rental)
**Best Loop: Group Booking Discount**
```
Trigger: After booking confirmation via WhatsApp
Message: "Terima kasih! 🚐 Tag teman Anda dan dapatkan diskon 10% untuk booking berikutnya!

Cara: Share link ini → Teman booking → Keduanya dapat diskon

📱 Share via WhatsApp sekarang"
Loop: Teman books → Both get 5% off next booking
Tracking: referral_id stored in booking record
```

**K-Factor Calculation:**
- Avg invites per user: 3
- Conversion rate per invite: 30%
- K = 3 × 0.30 = 0.9 (接近 viral!)

### 2. Best Property Malaysia (Real Estate B2B)
**Best Loop: Listing Boost Referral**
```
Trigger: After agent posts listing
Message: "🔥 Listing Anda di-boost! Bagikan ke 5 kolega dan dapatkan 1 boost ekstra gratis!

WhatsApp: [auto-generated link dengan referral code]"
Loop: Colleague views listing → Agent gets bonus visibility
K-Factor: 0.6-0.9 (B2B lebih slow tapi high value)
```

### 3. PT Lisaboy (B2B Manufacturing)
**Best Loop: Supplier Referral**
```
Trigger: After first purchase
Message: "Selamat! Konsultasi gratis untuk kolega Anda. 

Kirim nomor WA kolega → Kami hubungi → Keduanya dapat promo 10% untuk order pertama"
Loop: Colleague orders → Referral credited → Both get discount
K-Factor: 0.4-0.7 (B2B cycle lebih panjang)
```

### 4. ForYouTour (Premium Travel)
**Best Loop: Premium Circle**
```
Trigger: After premium booking
Message: "Welcome to our exclusive circle! 🌟 
Refer 3 corporate clients → Lifetime 5% discount untuk Anda

Corporate referral program: [link]"
K-Factor: 0.3-0.5 (High-value, lower volume)
```

## Implementation Checklist

### Database Requirements
```sql
CREATE TABLE viral_referrals (
  id INTEGER PRIMARY KEY,
  client_id TEXT,
  referral_id TEXT UNIQUE,
  referrer_contact TEXT,
  referred_contact TEXT,
  referral_channel TEXT, -- whatsapp, email, sms
  status TEXT, -- pending, converted, expired
  conversion_credited_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE viral_kpi (
  client_id TEXT,
  period_ymd TEXT,
  invites_sent INTEGER,
  conversions INTEGER,
  k_factor REAL,
  calculated_at DATETIME
);
```

### WhatsApp Integration
```javascript
// After conversion confirmed:
const { generateReferralMessage, createReferralLink } = require('./skills/viral-loop');
const referralLink = createReferralLink(clientId, userContact);
const message = generateReferralMessage(clientId, 'post-purchase');
await sendWhatsAppMessage(userContact, message);
```

## Tracking K-Factor
```javascript
async function calculateKFactor(clientId, period = 'daily') {
  const invites = await dbGet(`SELECT SUM(invites_sent) as total FROM viral_kpi WHERE client_id = ? AND period_ymd = ?`, [clientId, period]);
  const conversions = await dbGet(`SELECT SUM(conversions) as total FROM viral_kpi WHERE client_id = ? AND period_ymd = ?`, [clientId, period]);
  
  const k = conversions.total / invites.total;
  return {
    k_factor: k,
    status: k >= 1.0 ? 'VIRAL' : k >= 0.7 ? 'Growing' : 'Needs optimization'
  };
}
```
