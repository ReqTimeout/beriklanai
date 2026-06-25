// /scripts/middleware/marketing-translator.js
// Convert technical recommendations → simple, client-friendly language
// Goal: Client understands WITHOUT technical jargon

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

// Translation dictionary: tech term → simple explanation
const TRANSLATION_DICTIONARY = {
  'negative keyword': {
    simple: 'Filter out wrong searches',
    explanation: 'Kami temukan orang searching hal yang tidak relevan. Kami tandai supaya iklan Anda tidak muncul untuk mereka. Hasil: lebih sedikit klik sia-sia, biaya lebih murah.'
  },
  'stop ad group': {
    simple: 'Pause iklan yang tidak jalan',
    explanation: 'Iklan ini tidak hasilkan conversions. Kami pause supaya budget Anda malah fokus ke iklan yang BEKERJA. Hasil: ROI lebih baik.'
  },
  'pause campaign': {
    simple: 'Henti campaign yang underperform',
    explanation: 'Campaign ini cost per lead-nya terlalu tinggi. Kami stop dulu sampai kami optimize. Nanti kami start lagi dengan setting lebih baik.'
  },
  'increase bid': {
    simple: 'Naikin penawaran untuk tampil lebih sering',
    explanation: 'Iklan Anda bagus tapi muncul di posisi 5-6. Kami naikin bid supaya tampil di posisi 1-3. Hasil: lebih banyak clicks dari orang yang siap beli.'
  },
  'improve quality score': {
    simple: 'Buat landing page lebih relevan',
    explanation: 'Google lihat halaman landing Anda ga match sama iklan. Kami improve supaya lebih relevan. Hasil: iklan lebih sering tampil, biaya lebih murah.'
  },
  'optimize landing page': {
    simple: 'Perbaiki halaman landing',
    explanation: 'Traffic banyak datang tapi banyak yang pergi. Kami fix form, tombol, dan layout supaya lebih banyak yang convert. Hasil: lebih banyak leads dengan budget sama.'
  },
  'simplify form': {
    simple: 'Kurangi field di form',
    explanation: 'Form Anda terlalu banyak pertanyaan, banyak orang yang ga selesaikan. Kami hapus field tidak penting. Hasil: form completion rate naik 2-3x.'
  },
  'improve cta': {
    simple: 'Buat tombol "Hubungi" / "Beli" lebih menarik',
    explanation: 'Tombol Anda kecil dan tidak jelas. Kami bikin lebih besar, warna lebih menonjol, text lebih persuasif. Hasil: lebih banyak clicks.'
  },
  'add trust signals': {
    simple: 'Tambah tanda kepercayaan (review, sertifikat, dll)',
    explanation: 'Orang tidak percaya bisnis Anda belum. Kami tambahin customer reviews, rating, atau sertifikat. Hasil: conversion rate naik karena orang lebih percaya.'
  },
  'optimize keywords': {
    simple: 'Ganti keywords dengan yang lebih relevan',
    explanation: 'Keywords Anda sekarang terlalu luas atau tidak pas. Kami ganti dengan keywords lebih spesifik = lebih tinggi quality score + CPA lebih murah.'
  },
  'reduce bounce rate': {
    simple: 'Buat orang stay lebih lama di website',
    explanation: 'Banyak pengunjung langsung pergi. Kami improve loading speed, tambahin navigasi jelas, content lebih menarik. Hasil: orang stay lebih lama = lebih tinggi chance convert.'
  },
  'improve page speed': {
    simple: 'Bikin website loading lebih cepat',
    explanation: 'Website Anda loading lambat (>3 detik). Orang tidak sabar, langsung pergi. Kami optimize images dan code. Hasil: lebih cepat loading = bounce rate turun.'
  },
  'build backlinks': {
    simple: 'Minta website lain link ke website Anda',
    explanation: 'Google lihat berapa website link ke Anda = authority. Kami cari high-quality websites, minta mereka link ke konten Anda. Hasil: ranking naik, traffic naik.'
  },
  'publish content': {
    simple: 'Buat artikel / blog untuk Google indexing',
    explanation: 'Article baru = kesempatan baru untuk ranking di Google untuk keywords baru. Kami publish 2-4x per minggu. Hasil: organic traffic +100% dalam 3 bulan.'
  },
  'submit to gsc': {
    simple: 'Minta Google index website Anda lebih cepat',
    explanation: 'Halaman baru Anda tidak langsung ter-index. Kami submit ke Google Search Console supaya Google tau ada halaman baru. Hasil: faster indexing.'
  },
  'meta ads': {
    simple: 'Iklan di Facebook / Instagram',
    explanation: 'Iklan Anda di Facebook + Instagram (Meta). Bagus untuk retargeting (orang yang udah visit website) atau awareness (orang baru).'
  },
  'google ads': {
    simple: 'Iklan di Google Search / Display',
    explanation: 'Iklan Anda muncul saat orang search keyword di Google, atau di website lain via Google Display Network.'
  },
  'retargeting': {
    simple: 'Tampilkan iklan lagi ke orang yang udah visit website',
    explanation: 'Orang visit tapi tidak beli. Kami tampilkan iklan mereka lagi di Facebook/Instagram dengan penawaran khusus. Hasilnya: conversion rate retargeting biasanya 5-10x lebih tinggi.'
  },
  'audience expansion': {
    simple: 'Cari audience baru yang mirip dengan customer Anda',
    explanation: 'Kami buat "lookalike audience" - orang yang mirip dengan customer Anda. Hasil: ads reach orang yang lebih likely to convert.'
  },
  'audience fatigue': {
    simple: 'Audience Anda udah bosan lihat iklan yang sama',
    explanation: 'Orang yang sama lihat iklan Anda terus-terus = fatigue. CTR dan conversion turun. Kami ganti creative / audience. Hasil: performance balik naik.'
  },
  'test creative': {
    simple: 'Test iklan dengan design / copy berbeda',
    explanation: 'Tidak tahu creative mana yang paling bagus. Kami jalanin A/B test: creative A vs creative B. Hasil: tahu exact creative mana yang paling profitable.'
  },
  'daily budget': {
    simple: 'Budget harian berapa yang dialokasikan untuk iklan',
    explanation: 'Setiap hari Google spend sampai limit daily budget. Kami tentukan berapa per hari supaya efficient dan reach target.'
  },
  'conversion tracking': {
    simple: 'Setup tracking supaya tahu orang mana yang convert',
    explanation: 'Google tidak tahu orang mana yang beli / daftar. Kami setup pixel tracking supaya Google bisa track conversion. Hasil: iklan bisa optimize untuk conversion.'
  },
  'seo audit': {
    simple: 'Check website dari segi SEO',
    explanation: 'Kami scan website: loading speed, mobile friendly, keywords, backlinks, dll. Hasilnya: list specific things to fix untuk ranking lebih tinggi.'
  },
  'competitor analysis': {
    simple: 'Lihat apa yang dilakukan competitor',
    explanation: 'Kami research 3-5 top competitors: keywords mereka, ads mereka, content strategy. Hasil: kami ketahuan opportunities yang competitor lewatkan.'
  },
  'roi': {
    simple: 'Return on Investment - berapa rupiah balik untuk setiap rupiah yang dikeluarkan',
    explanation: 'Contoh: Anda spend Rp1.000.000 di ads, balik revenue Rp3.000.000 = ROI 3x (atau 300%).'
  },
  'roas': {
    simple: 'Return on Ad Spend - berapa rupiah revenue untuk setiap rupiah spend iklan',
    explanation: 'ROAS 3x = spend Rp1 dapat revenue Rp3. Target kami biasanya ROAS 2.5x - 3x untuk profitable.'
  },
  'cpa': {
    simple: 'Cost Per Acquisition - berapa cost per 1 customer',
    explanation: 'Contoh: spend Rp500.000 dapat 5 customers = CPA Rp100.000/customer. Target kami biasanya CPA < revenue per customer.'
  },
  'ctr': {
    simple: 'Click Through Rate - % orang yang click iklan',
    explanation: 'Kalau iklan dilihat 1000x dan 50 click = CTR 5%. Benchmark Google Ads ~2%, Meta ~1%. Kalau Anda tinggi = iklan Anda relevance bagus.'
  },
  'cpc': {
    simple: 'Cost Per Click - berapa cost per 1 click',
    explanation: 'Spend Rp100.000 dapat 10 clicks = CPC Rp10.000. Tergantung keyword + quality score + bidding strategy.'
  },
  'cpm': {
    simple: 'Cost Per Mille (1000 impressions)',
    explanation: 'Berapa cost untuk 1000 orang lihat iklan. Display ads / Meta biasanya hitung pakai CPM.'
  },
  'impression': {
    simple: 'Berapa kali iklan Anda dilihat orang',
    explanation: 'Contoh: iklan Anda dilihat 10.000 kali = 10.000 impressions (regardless mereka click atau tidak).'
  },
  'conversion': {
    simple: 'Orang yang udah complete goal (purchase, sign up, contact, dll)',
    explanation: 'Goal Anda bisa: pembelian, form submitted, phone call, atau download. Conversion = goal tercapai.'
  },
  'funnel': {
    simple: 'Perjalanan customer dari awareness → purchase',
    explanation: 'Top of funnel: orang kenal brand. Middle: interested. Bottom: siap beli. Kami optimize setiap stage.'
  },
  'lead': {
    simple: 'Orang yang tertarik dengan produk/service Anda',
    explanation: 'Lead = orang yang submit form, call Anda, atau chat Anda. Belum tentu convert jadi customer.'
  },
  'conversion rate': {
    simple: '% dari visitor yang convert (jadi customer)',
    explanation: 'Contoh: 1000 visitor, 20 yang beli = conversion rate 2%. E-commerce benchmark 0.5-2%, service benchmark 2-5%.'
  },
  'seo ranking': {
    simple: 'Posisi website Anda di Google search results',
    explanation: 'Ranking 1 = posisi pertama. Ranking 5 = posisi 5. Target kami top 10 untuk profitable keywords.'
  },
  'organic traffic': {
    simple: 'Traffic dari Google (bukan dari ads/paid)',
    explanation: 'Orang yang find website Anda via organic search (tidak via ads). Ini traffic "free" yang sustainable.'
  },
  'paid traffic': {
    simple: 'Traffic dari iklan (Google Ads, Meta Ads, dll)',
    explanation: 'Orang yang click iklan Anda. Ini traffic yang bayar per click atau impression.'
  }
};

/**
 * Translate technical recommendation to marketing language
 * @param {object} recommendation - { action_area, recommendation, expected_outcome, primary_metric }
 * @returns {string} - Marketing explanation
 */
function translateRecommendation(recommendation) {
  if (!recommendation || !recommendation.recommendation) {
    return 'Action recommended for improvement.';
  }

  const techText = recommendation.recommendation.toLowerCase();
  
  // Try exact matches first
  for (const [techTerm, translation] of Object.entries(TRANSLATION_DICTIONARY)) {
    if (techText.includes(techTerm)) {
      return `${translation.simple}: ${translation.explanation}`;
    }
  }

  // If no match, generate generic explanation
  return generateGenericExplanation(recommendation);
}

function generateGenericExplanation(rec) {
  const actionArea = rec.action_area || 'Strategy';
  const metric = rec.primary_metric || 'performance';
  const outcome = rec.expected_outcome || 'improvement';

  const explanations = {
    'google-ads': `Kami optimize Google Ads campaign Anda untuk ${outcome}. Expected result: ${metric} lebih baik.`,
    'meta-ads': `Kami improve Meta (Facebook/Instagram) ads untuk ${outcome}. Expected result: ROAS lebih tinggi.`,
    'seo': `Kami improve SEO: content, keywords, backlinks. Expected result: ${metric} naik.`,
    'ui/ux': `Kami improve website experience (speed, design, UX). Expected result: conversion rate naik.`,
    'content': `Kami publish quality content untuk attract customers. Expected result: organic traffic + leads naik.`,
    'tracking': `Kami setup proper tracking / analytics. Expected result: kami bisa measure ${metric} dengan akurat.`,
    'default': `Kami improve ${actionArea} untuk ${outcome}. Expected result: ${metric} lebih baik.`
  };

  const key = actionArea ? actionArea.split('-')[0].toLowerCase() : 'default';
  return explanations[key] || explanations['default'];
}

module.exports = { translateRecommendation, TRANSLATION_DICTIONARY };
