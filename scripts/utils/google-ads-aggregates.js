'use strict';

const GOOGLE_ADS_PLATFORM_SQL = "LOWER(COALESCE(platform, 'google_ads')) IN ('google_ads', 'google-ads', 'ads', 'google')";
const GOOGLE_ADS_DAY_KEY_SQL = "DATE(datetime(timestamp, '+7 hours'))";

function buildLatestGoogleAdsCampaignDaySubquery(whereSql = '1=1') {
    return `
        SELECT
            client_id,
            day_key,
            campaign_id,
            campaign_name,
            campaign_status,
            spend,
            conversions,
            clicks,
            impressions,
            snapshot_ts
        FROM (
            SELECT
                client_id,
                ${GOOGLE_ADS_DAY_KEY_SQL} AS day_key,
                COALESCE(campaign_id, '') AS campaign_id,
                COALESCE(campaign_name, '') AS campaign_name,
                COALESCE(campaign_status, '') AS campaign_status,
                CAST(COALESCE(spend, 0) AS REAL) AS spend,
                CAST(COALESCE(conversions, 0) AS REAL) AS conversions,
                CAST(COALESCE(clicks, 0) AS REAL) AS clicks,
                CAST(COALESCE(impressions, 0) AS REAL) AS impressions,
                datetime(timestamp) AS snapshot_ts,
                ROW_NUMBER() OVER (
                    PARTITION BY client_id, ${GOOGLE_ADS_DAY_KEY_SQL}, COALESCE(campaign_id, ''), COALESCE(campaign_name, '')
                    ORDER BY datetime(timestamp) DESC, id DESC
                ) AS rn
            FROM ads_snapshots
            WHERE ${GOOGLE_ADS_PLATFORM_SQL}
              AND ${whereSql}
        ) latest_google_ads_daily
        WHERE rn = 1
    `;
}

function buildGoogleAdsTotalsQuery(options = {}) {
    const whereSql = options.whereSql || '1=1';
    const groupBy = Array.isArray(options.groupBy) ? options.groupBy.filter(Boolean) : [];
    const orderBy = String(options.orderBy || '').trim();
    const limit = Number.isFinite(Number(options.limit)) ? Math.max(0, Number(options.limit)) : null;
    const selectPrefix = groupBy.length > 0 ? `${groupBy.join(', ')},\n               ` : '';
    const groupSql = groupBy.length > 0 ? `\n        GROUP BY ${groupBy.join(', ')}` : '';
    const orderSql = orderBy ? `\n        ORDER BY ${orderBy}` : '';
    const limitSql = limit && limit > 0 ? `\n        LIMIT ${limit}` : '';

    return `
        SELECT ${selectPrefix}COALESCE(SUM(spend), 0) AS spend,
               COALESCE(SUM(conversions), 0) AS conversions,
               COALESCE(SUM(clicks), 0) AS clicks,
               COALESCE(SUM(impressions), 0) AS impressions
        FROM (${buildLatestGoogleAdsCampaignDaySubquery(whereSql)}) google_ads_daily
        ${groupSql}${orderSql}${limitSql}
    `;
}

function buildGoogleAdsCampaignBreakdownQuery(options = {}) {
    const whereSql = options.whereSql || '1=1';
    const limit = Number.isFinite(Number(options.limit)) ? Math.max(1, Number(options.limit)) : 20;

    return `
        WITH google_ads_daily AS (
            ${buildLatestGoogleAdsCampaignDaySubquery(whereSql)}
        ),
        latest_status AS (
            SELECT
                campaign_name,
                campaign_status,
                snapshot_ts,
                ROW_NUMBER() OVER (
                    PARTITION BY campaign_name
                    ORDER BY datetime(snapshot_ts) DESC, campaign_status DESC
                ) AS rn
            FROM google_ads_daily
        )
        SELECT
            MAX(daily.campaign_id) AS campaign_id,
            daily.campaign_name,
            COALESCE(SUM(daily.spend), 0) AS spend,
            COALESCE(SUM(daily.impressions), 0) AS impressions,
            COALESCE(SUM(daily.clicks), 0) AS clicks,
            COALESCE(SUM(daily.conversions), 0) AS conversions,
            MAX(datetime(daily.snapshot_ts)) AS last_seen_at,
            status.campaign_status AS campaign_status
        FROM google_ads_daily daily
        LEFT JOIN latest_status status
          ON status.campaign_name = daily.campaign_name
         AND status.rn = 1
        GROUP BY daily.campaign_name, status.campaign_status
        ORDER BY spend DESC, conversions DESC, clicks DESC
        LIMIT ${limit}
    `;
}

module.exports = {
    GOOGLE_ADS_PLATFORM_SQL,
    GOOGLE_ADS_DAY_KEY_SQL,
    buildLatestGoogleAdsCampaignDaySubquery,
    buildGoogleAdsTotalsQuery,
    buildGoogleAdsCampaignBreakdownQuery,
};