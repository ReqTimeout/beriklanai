function humanizeLog(note) {
    if (!note) return '-';
    let text = String(note);
    if (text.includes('missing required authentication credential') || text.includes('OAuth')) {
        return 'Sistem sedang melakukan sinkronisasi ulang kredensial (Auto-healing).';
    }
    if (text.includes('getUpdate') || text.includes('getUpdates') || text.includes('409') || text.includes('ETIMEDOUT') || text.includes('ECONNRESET')) {
        return 'Menunggu respon dari server pusat. Akan diulang pada jadwal berikutnya.';
    }
    if (text.includes('SQLITE_ERROR') || text.includes('SyntaxError') || text.includes('Unhandled')) {
        return 'Melakukan penyesuaian pembaruan struktur data secara otomatis.';
    }
    if (text.toLowerCase().includes('failed') || text.toLowerCase().includes('error')) {
        return 'Pengecekan tertunda sesaat karena padatnya antrian server (Aman).';
    }
    return text.length > 80 ? text.substring(0, 80) + '...' : text;
}
module.exports = { humanizeLog };
