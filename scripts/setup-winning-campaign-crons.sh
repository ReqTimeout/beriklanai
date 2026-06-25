#!/bin/bash
# setup-winning-campaign-crons.sh
# Setup cron jobs for winning campaign system

cd /root/.openclaw/workspace

echo "Setting up cron jobs for Winning Campaign System..."

# Backup current crontab
crontab -l > /tmp/crontab-backup-$(date +%Y%m%d).txt 2>/dev/null

# Remove old winning-related crons (if any)
crontab -l | grep -v "winning\|hourly-metrics\|self-evolving" > /tmp/crontab-new.txt 2>/dev/null

# Add new crons
cat >> /tmp/crontab-new.txt << 'EOF'

# ===== WINNING CAMPAIGN SYSTEM =====
# Hourly metrics collection (every hour)
0 * * * * node /root/.openclaw/workspace/scripts/hourly-metrics-collector.js >> /root/.openclaw/workspace/logs/hourly-metrics.log 2>&1

# Winning campaign analysis (every 4 hours)
0 */4 * * * node /root/.openclaw/workspace/scripts/winning-campaign-executor.js >> /root/.openclaw/workspace/logs/winning-executor.log 2>&1

# Self-evolving daily loop (11:59 PM every day)
59 23 * * * node /root/.openclaw/workspace/scripts/self-evolving/daily-loop.js >> /root/.openclaw/workspace/logs/self-evolving.log 2>&1

# SEO Writer (every 2 hours)
0 */2 * * * node /root/.openclaw/workspace/scripts/seo_writer.js >> /root/.openclaw/workspace/logs/seo_writer.log 2>&1

# Ads monitoring (every 30 min - already exists)
# */30 * * * * node /root/.openclaw/workspace/scripts/ads-monitor.js >> /root/.openclaw/workspace/logs/ads-patrol.log 2>&1

# GSC Index check (every hour)
30 * * * * node /root/.openclaw/workspace/scripts/gsc-index-check.js >> /root/.openclaw/workspace/logs/gsc-index.log 2>&1

# Backlink processor (every 4 hours)
0 */4 * * * node /root/.openclaw/workspace/scripts/backlink-processor.js >> /root/.openclaw/workspace/logs/backlink.log 2>&1

# Outbound orchestrator (every 4 hours)
0 */4 * * * node /root/.openclaw/workspace/scripts/outbound/orchestrator.js >> /root/.openclaw/workspace/logs/outbound.log 2>&1
EOF

# Install new crontab
crontab /tmp/crontab-new.txt

echo "Cron jobs installed. Current crontab:"
crontab -l

# Create log directory if not exists
mkdir -p /root/.openclaw/workspace/logs

echo ""
echo "Setup complete!"
