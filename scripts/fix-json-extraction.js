const fs = require('fs');
let content = fs.readFileSync('scripts/skill-automation.js', 'utf8');

// Find and replace the JSON parsing section
const oldCode = `let experiments = [];
      try {
        const jsonMatch = (result || '').match(/\\[[\\s\\S]*?\\]/);
        if (jsonMatch) experiments = JSON.parse(jsonMatch[0]);
      } catch { /* parse failure, use as summary */ }`;

const newCode = `// Extract JSON - handle code blocks and nested arrays
      let jsonText = result || '';
      // Remove code fences
      jsonText = jsonText.replace(/```json\\s*/g, '').replace(/```\\s*/g, '');
      // Find JSON array - match from first [ to last ]
      const firstBracket = jsonText.indexOf('[');
      const lastBracket = jsonText.lastIndexOf(']');
      let experiments = [];
      if (firstBracket !== -1 && lastBracket !== -1) {
        const jsonStr = jsonText.substring(firstBracket, lastBracket + 1);
        try { experiments = JSON.parse(jsonStr); } catch { /* parse failure */ }
      }`;

if (content.includes(oldCode)) {
  content = content.replace(oldCode, newCode);
  fs.writeFileSync('scripts/skill-automation.js', content);
  console.log('Fixed JSON extraction');
} else {
  console.log('Could not find target code - checking current state');
  // Find what's actually there
  const lines = content.split('\n');
  const startIdx = lines.findIndex(l => l.includes('let experiments'));
  if (startIdx !== -1) {
    console.log('Found at line', startIdx + 1, ':', lines.slice(startIdx, startIdx + 5).join(' '));
  }
}