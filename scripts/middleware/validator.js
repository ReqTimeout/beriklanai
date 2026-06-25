// scripts/middleware/validator.js
// Validator Middleware for Sheets Data Integrity

function validateAndFormatRow(data, schema) {
    // Basic validation: Check required fields, check types
    const formatted = [];
    const errors = [];

    for (const field of schema) {
        let value = data[field.name];
        
        // Defaulting
        if (value === undefined || value === null) {
            value = field.default || "";
        }

        // Type conversion
        if (field.type === 'number' && typeof value !== 'number') {
            value = Number(value);
            if (isNaN(value)) {
                if (field.required) errors.push(`Field ${field.name} is required to be a number.`);
                value = 0;
            }
        } else if (field.type === 'string') {
            value = String(value);
        }

        formatted.push(value);
    }

    return { formatted, errors };
}

module.exports = { validateAndFormatRow };
