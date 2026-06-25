#!/bin/bash
# Scripts: refresh-google-tokens.sh
# Update Google OAuth refresh tokens after manual refresh

# Usage: ./refresh-google-tokens.sh <GOOGLE_ADS_REFRESH_TOKEN> <GA4_REFRESH_TOKEN> <GSC_REFRESH_TOKEN> <GOOGLE_DRIVE_REFRESH_TOKEN>

VENV_ENVS="/root/.openclaw/workspace/.env"

if [ -z "$1" ]; then
    echo "Usage: $0 <GOOGLE_ADS_REFRESH_TOKEN> <GA4_REFRESH_TOKEN> <GSC_REFRESH_TOKEN> [GOOGLE_DRIVE_REFRESH_TOKEN]"
    echo ""
    echo "Get new tokens from:"
    echo "  Google Ads:  https://accounts.google.com/o/oauth2/auth?client_id=${GOOGLE_CLIENT_ID:-YOUR_CLIENT_ID}&redirect_uri=http://localhost:3000/callback&scope=https://www.googleapis.com/auth/adwords&access_type=offline&prompt=consent"
    exit 1
fi

# Backup .env
cp "$VENV_ENVS" "${VENV_ENVS}.bak.$(date +%Y%m%d_%H%M%S)"

# Update tokens
sed -i "s/^GOOGLE_ADS_REFRESH_TOKEN=.*/GOOGLE_ADS_REFRESH_TOKEN=$1/" "$VENV_ENVS"
sed -i "s/^GOOGLE_REFRESH_TOKEN=.*/GOOGLE_REFRESH_TOKEN=$1/" "$VENV_ENVS"
sed -i "s/^GA4_REFRESH_TOKEN=.*/GA4_REFRESH_TOKEN=$2/" "$VENV_ENVS"
sed -i "s/^GSC_REFRESH_TOKEN=.*/GSC_REFRESH_TOKEN=$3/" "$VENV_ENVS"

if [ -n "$4" ]; then
    sed -i "s/^GOOGLE_DRIVE_REFRESH_TOKEN=.*/GOOGLE_DRIVE_REFRESH_TOKEN=$4/" "$VENV_ENVS"
fi

echo "✅ Tokens updated in $VENV_ENVS"
echo "🔄 Restart agency-os: pm2 restart agency-os"
echo "🔄 Restart agency-web: pm2 restart agency-web"