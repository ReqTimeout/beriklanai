function formatReport(title, emoji, metrics = {}, status = "Optimal", nextStep = "") {
    const lines = Object.entries(metrics)
        .map(([key, val]) => `• ${key}: ${val}`)
        .join('\n');

    let text = `${emoji} ${title}\n${lines}\n\nStatus: ${status}`;
    if (nextStep) text += `\n\nNext: ${nextStep}`;
    
    return text.trim();
}

function formatWorkerSummary(worker, status, metrics = {}, notes = []) {
    const lines = Object.entries(metrics)
        .map(([key, val]) => `- ${key}: ${val}`)
        .join('\n');

    const noteLines = (notes || []).length > 0
        ? `\nNotes:\n${notes.map((n) => `- ${n}`).join('\n')}`
        : '';

    return [
        `[${worker}]`,
        `Status: ${status}`,
        lines,
        noteLines,
    ].filter(Boolean).join('\n').trim();
}

module.exports = { formatReport, formatWorkerSummary };
