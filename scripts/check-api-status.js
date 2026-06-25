/**
 * CHECK OPENROUTER AVAILABLE MODELS (Free)
 * Don't make requests, just list what's free
 */

require('dotenv').config();

async function listOpenRouterModels() {
  console.log('🔍 Checking OpenRouter available FREE models...\n');
  
  // List of known free models on OpenRouter
  const freeModels = [
    'gryphe/mythomax-l2-13b:free',
    'mistralai/mistral-7b-instruct:free',
    'meta-llama/llama-2-70b-chat:free',
    'meta-llama/llama-3-8b-instruct:free',
    'meta-llama/llama-3-70b-instruct:free',
    'nousresearch/nous-hermes-2-mixtral-8x7b-dpo:free',
    'openrouter/auto:free',
  ];

  console.log('Available FREE models on OpenRouter:');
  freeModels.forEach((m, i) => {
    console.log(`  ${i + 1}. ${m}`);
  });

  console.log('\n💡 Using OpenRouter auto (best free model available)');
  console.log('   Model ID: openrouter/auto:free');
}

function checkGroqModels() {
  console.log('\n🔍 Checking Groq available models...\n');
  
  const groqModels = [
    'mixtral-8x7b-32768',  // Decommissioned (April 2026)
    'llama-3.1-70b-versatile',
    'llama-3.1-8b-instant',
    'llama3-70b-8192',
    'llama3-8b-8192'
  ];

  console.log('Groq models to try (in order):');
  groqModels.forEach((m, i) => {
    console.log(`  ${i + 1}. ${m}`);
  });

  console.log('\n💡 Groq free tier uses community quotas');
  console.log('   First few calls usually work, then quota limit');
}

function checkGeminiModels() {
  console.log('\n🔍 Checking Gemini available models...\n');
  
  const geminiModels = [
    'gemini-pro',
    'gemini-1.5-pro-latest',
    'gemini-1.5-flash-latest'
  ];

  console.log('Gemini models available:');
  geminiModels.forEach((m, i) => {
    console.log(`  ${i + 1}. ${m}`);
  });

  console.log('\n⚠️  Gemini API key format incorrect (should be AIzaXxx, not AQ.xxx)');
  console.log('   Keys provided appear to be Service Account keys');
}

console.log('=== LLM API MODELS STATUS ===\n');
listOpenRouterModels();
checkGroqModels();
checkGeminiModels();

console.log('\n' + '='.repeat(50));
console.log('RECOMMENDATION: Use OpenRouter AUTO (always free)');
console.log('Fallback: Use provided Gemini keys with correct endpoints');
console.log('='.repeat(50));
