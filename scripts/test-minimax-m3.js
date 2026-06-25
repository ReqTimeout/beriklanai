#!/usr/bin/env node
// Test MiniMax-M3 via NVIDIA API
const { callMiniMaxM3 } = require('./openrouter-client');

const prompt = process.argv[2] || 'What is 2+2? Explain briefly.';

console.log('🚀 Calling MiniMax-M3 via NVIDIA API...\n');
console.log(`Prompt: ${prompt}\n`);

callMiniMaxM3(prompt, {
    maxTokens: 512,
    temperature: 0.7,
})
    .then(result => {
        if (result.success) {
            console.log('✅ Success!');
            console.log(`Model: ${result.model}`);
            console.log(`Tokens used: ${result.tokensUsed?.total}`);
            console.log(`\nResponse:\n${result.content}`);
        } else {
            console.log('❌ Failed:', result.error);
            if (result.statusCode) console.log(`Status: ${result.statusCode}`);
        }
        process.exit(result.success ? 0 : 1);
    })
    .catch(err => {
        console.error('Fatal error:', err);
        process.exit(1);
    });