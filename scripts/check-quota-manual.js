
const { checkQuota } = require('./openrouter-client');

async function main() {
    try {
        const quota = await checkQuota();
        console.log(JSON.stringify(quota, null, 2));
    } catch (err) {
        console.error('Error checking quota:', err);
    }
}

main();
