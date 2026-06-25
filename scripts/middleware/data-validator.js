// scripts/middleware/data-validator.js
function formatCurrencyCell(value) {
    const num = Number(value || 0);
    return `Rp. ${Math.round(num).toLocaleString('id-ID')}`;
}

function validateAndFormatRow(row, expectedSchema) {
    const formatted = row.map((val, index) => {
        const type = expectedSchema[index];
        if (val === null || val === undefined || val === '') return 'Data belum tersedia';
        
        if (type === 'currency') return formatCurrencyCell(val);
        if (type === 'number') {
            const num = Number(val);
            return Number.isFinite(num) ? num : 0;
        }
        return String(val);
    });
    return formatted;
}

module.exports = { validateAndFormatRow };
