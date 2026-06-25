#!/usr/bin/env python3
"""
Google Ads API Mutation Script — Execute write operations.

Supports:
  - pause-campaign <campaign_id>
  - resume-campaign <campaign_id>
  - pause-adgroup <adgroup_id>
  - resume-adgroup <adgroup_id>
  - pause-ad <adgroup_id> <ad_id>
  - resume-ad <adgroup_id> <ad_id>
  - set-budget <campaign_id> <amount_micros>
  - add-negative-keywords <campaign_id> <keyword1> [keyword2 ...]
  - set-bid-modifier <campaign_id> <criterion_type> <modifier_value>
  - add-keywords <adgroup_id> <keyword1> [keyword2 ...]

Safety: All mutations require --confirm flag (dry-run by default).

Output format: JSON for machine parsing (easier notification logging)
  {"status": "success", "action": "...", "details": {...}}
"""

import sys
import os
import argparse
import json
from pathlib import Path

# Load .env from workspace root
_env_path = Path(__file__).resolve().parents[3] / '.env'
if _env_path.exists():
    with open(_env_path) as _f:
        for _line in _f:
            _line = _line.strip()
            if _line and not _line.startswith('#') and '=' in _line:
                _k, _, _v = _line.partition('=')
                _k = _k.strip()
                _v = _v.strip()
                os.environ.setdefault(_k, _v)
                # Handle GOOGLE_ADS_USE_PROTO_PLUS -> use_proto_plus
                if _k == 'GOOGLE_ADS_USE_PROTO_PLUS':
                    os.environ.setdefault('use_proto_plus', _v)

from google.ads.googleads.client import GoogleAdsClient
from google.ads.googleads.errors import GoogleAdsException
from google.protobuf import field_mask_pb2


# Manager account IDs that have access to client accounts
# Use 9678844213 (MCC manager) instead of GOOGLE_ADS_LOGIN_CUSTOMER_ID which is 8321978664
MANAGER_LOGIN_CUSTOMER_ID = '9678844213'


def get_client():
    """Load GoogleAdsClient with proper config including correct login_customer_id."""
    config = {
        "developer_token": os.environ.get("GOOGLE_ADS_DEVELOPER_TOKEN"),
        "client_id": os.environ.get("GOOGLE_ADS_CLIENT_ID"),
        "client_secret": os.environ.get("GOOGLE_ADS_CLIENT_SECRET"),
        "refresh_token": os.environ.get("GOOGLE_ADS_REFRESH_TOKEN"),
        "login_customer_id": MANAGER_LOGIN_CUSTOMER_ID,
        "use_proto_plus": os.environ.get("use_proto_plus", "True").lower() == "true"
    }
    return GoogleAdsClient.load_from_dict(config)


def clean_account_id(account_id):
    """Ensure account ID is 10-digit string without dashes."""
    return account_id.replace('-', '').strip()


def get_customer(client, account_id):
    """Get a customer/client with proper login-customer-id for manager access."""
    customer = client.get_type('Customer')
    customer.id = account_id
    # If we have a login_customer_id (manager account), use it
    if LOGIN_CUSTOMER_ID:
        customer.login_customer_id = LOGIN_CUSTOMER_ID
    return customer


def result_json(status, action, details):
    """Print structured JSON result for notification parsing."""
    output = {"status": status, "action": action, "details": details}
    print(json.dumps(output, indent=2))
    return output


def pause_campaign(client, account_id, campaign_id, confirm=False):
    """Pause a campaign by ID."""
    account_id = clean_account_id(account_id)
    resource_name = client.get_service("CampaignService").campaign_path(account_id, campaign_id)

    if not confirm:
        msg = f"[DRY-RUN] Would pause campaign {campaign_id} ({resource_name})"
        print(msg)
        return result_json("dry_run", "pause_campaign", {"campaign_id": campaign_id, "message": msg})

    campaign_operation = client.get_type("CampaignOperation")
    campaign = campaign_operation.update
    campaign.resource_name = resource_name
    campaign.status = client.enums.CampaignStatusEnum.PAUSED
    client.copy_from(campaign_operation.update_mask, field_mask_pb2.FieldMask(paths=["status"]))

    campaign_service = client.get_service("CampaignService")
    response = campaign_service.mutate_campaigns(
        customer_id=account_id,
        operations=[campaign_operation],
    )
    result = result_json("success", "pause_campaign", {
        "campaign_id": campaign_id,
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })
    return result


def resume_campaign(client, account_id, campaign_id, confirm=False):
    """Resume (enable) a campaign by ID."""
    account_id = clean_account_id(account_id)
    resource_name = client.get_service("CampaignService").campaign_path(account_id, campaign_id)

    if not confirm:
        msg = f"[DRY-RUN] Would resume campaign {campaign_id} ({resource_name})"
        print(msg)
        return result_json("dry_run", "resume_campaign", {"campaign_id": campaign_id, "message": msg})

    campaign_operation = client.get_type("CampaignOperation")
    campaign = campaign_operation.update
    campaign.resource_name = resource_name
    campaign.status = client.enums.CampaignStatusEnum.ENABLED
    client.copy_from(campaign_operation.update_mask, field_mask_pb2.FieldMask(paths=["status"]))

    campaign_service = client.get_service("CampaignService")
    response = campaign_service.mutate_campaigns(
        customer_id=account_id,
        operations=[campaign_operation],
    )
    return result_json("success", "resume_campaign", {
        "campaign_id": campaign_id,
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })


def pause_adgroup(client, account_id, adgroup_id, confirm=False):
    """Pause an ad group by ID."""
    account_id = clean_account_id(account_id)
    resource_name = client.get_service("AdGroupService").ad_group_path(account_id, adgroup_id)

    if not confirm:
        msg = f"[DRY-RUN] Would pause ad group {adgroup_id} ({resource_name})"
        print(msg)
        return result_json("dry_run", "pause_adgroup", {"adgroup_id": adgroup_id, "message": msg})

    operation = client.get_type("AdGroupOperation")
    adgroup = operation.update
    adgroup.resource_name = resource_name
    adgroup.status = client.enums.AdGroupStatusEnum.PAUSED
    client.copy_from(operation.update_mask, field_mask_pb2.FieldMask(paths=["status"]))

    service = client.get_service("AdGroupService")
    response = service.mutate_ad_groups(
        customer_id=account_id,
        operations=[operation],
    )
    return result_json("success", "pause_adgroup", {
        "adgroup_id": adgroup_id,
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })


def resume_adgroup(client, account_id, adgroup_id, confirm=False):
    """Resume an ad group by ID."""
    account_id = clean_account_id(account_id)
    resource_name = client.get_service("AdGroupService").ad_group_path(account_id, adgroup_id)

    if not confirm:
        msg = f"[DRY-RUN] Would resume ad group {adgroup_id} ({resource_name})"
        print(msg)
        return result_json("dry_run", "resume_adgroup", {"adgroup_id": adgroup_id, "message": msg})

    operation = client.get_type("AdGroupOperation")
    adgroup = operation.update
    adgroup.resource_name = resource_name
    adgroup.status = client.enums.AdGroupStatusEnum.ENABLED
    client.copy_from(operation.update_mask, field_mask_pb2.FieldMask(paths=["status"]))

    service = client.get_service("AdGroupService")
    response = service.mutate_ad_groups(
        customer_id=account_id,
        operations=[operation],
    )
    return result_json("success", "resume_adgroup", {
        "adgroup_id": adgroup_id,
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })


def pause_ad(client, account_id, adgroup_id, ad_id, confirm=False):
    """Pause a specific ad."""
    account_id = clean_account_id(account_id)
    resource_name = client.get_service("AdGroupAdService").ad_group_ad_path(account_id, adgroup_id, ad_id)

    if not confirm:
        msg = f"[DRY-RUN] Would pause ad {ad_id} in adgroup {adgroup_id}"
        print(msg)
        return result_json("dry_run", "pause_ad", {"ad_id": ad_id, "adgroup_id": adgroup_id, "message": msg})

    operation = client.get_type("AdGroupAdOperation")
    ad = operation.update
    ad.resource_name = resource_name
    ad.status = client.enums.AdGroupAdStatusEnum.PAUSED
    client.copy_from(operation.update_mask, field_mask_pb2.FieldMask(paths=["status"]))

    service = client.get_service("AdGroupAdService")
    response = service.mutate_ad_group_ads(
        customer_id=account_id,
        operations=[operation],
    )
    return result_json("success", "pause_ad", {
        "ad_id": ad_id,
        "adgroup_id": adgroup_id,
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })


def resume_ad(client, account_id, adgroup_id, ad_id, confirm=False):
    """Resume a specific ad."""
    account_id = clean_account_id(account_id)
    resource_name = client.get_service("AdGroupAdService").ad_group_ad_path(account_id, adgroup_id, ad_id)

    if not confirm:
        msg = f"[DRY-RUN] Would resume ad {ad_id} in adgroup {adgroup_id}"
        print(msg)
        return result_json("dry_run", "resume_ad", {"ad_id": ad_id, "adgroup_id": adgroup_id, "message": msg})

    operation = client.get_type("AdGroupAdOperation")
    ad = operation.update
    ad.resource_name = resource_name
    ad.status = client.enums.AdGroupAdStatusEnum.ENABLED
    client.copy_from(operation.update_mask, field_mask_pb2.FieldMask(paths=["status"]))

    service = client.get_service("AdGroupAdService")
    response = service.mutate_ad_group_ads(
        customer_id=account_id,
        operations=[operation],
    )
    return result_json("success", "resume_ad", {
        "ad_id": ad_id,
        "adgroup_id": adgroup_id,
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })


def set_budget(client, account_id, campaign_id, amount_micros, confirm=False):
    """Update campaign budget amount."""
    account_id = clean_account_id(account_id)

    # First get the campaign's current budget resource
    query = f"""
        SELECT campaign.campaign_budget
        FROM campaign
        WHERE campaign.id = {campaign_id}
    """
    ga_service = client.get_service("GoogleAdsService")
    search_request = client.get_type("SearchGoogleAdsRequest")
    search_request.customer_id = account_id
    search_request.query = query
    results = ga_service.search(request=search_request)
    budget_resource = None
    for row in results:
        budget_resource = row.campaign.campaign_budget
        break

    if not budget_resource:
        return result_json("error", "set_budget", {
            "campaign_id": campaign_id,
            "error": f"Campaign {campaign_id} not found or has no budget"
        })

    if not confirm:
        msg = f"[DRY-RUN] Would set budget for campaign {campaign_id} to {amount_micros} micros ({int(amount_micros)/1_000_000:.2f})"
        print(msg)
        return result_json("dry_run", "set_budget", {"campaign_id": campaign_id, "amount_micros": amount_micros, "message": msg})

    operation = client.get_type("CampaignBudgetOperation")
    budget = operation.update
    budget.resource_name = budget_resource
    budget.amount_micros = int(amount_micros)
    client.copy_from(operation.update_mask, field_mask_pb2.FieldMask(paths=["amount_micros"]))

    budget_service = client.get_service("CampaignBudgetService")
    response = budget_service.mutate_campaign_budgets(
        customer_id=account_id,
        operations=[operation],
    )
    return result_json("success", "set_budget", {
        "campaign_id": campaign_id,
        "amount_micros": amount_micros,
        "amount_display": f"Rp {int(amount_micros)/1_000_000:.0f}",
        "resource_name": response.results[0].resource_name,
        "account_id": account_id
    })


def add_negative_keywords(client, account_id, campaign_id, keywords, confirm=False):
    """Add negative keywords to a campaign."""
    account_id = clean_account_id(account_id)
    campaign_resource = client.get_service("CampaignService").campaign_path(account_id, campaign_id)

    if not confirm:
        msg = f"[DRY-RUN] Would add {len(keywords)} negative keywords to campaign {campaign_id}:"
        print(msg)
        for kw in keywords:
            print(f"  - {kw}")
        return result_json("dry_run", "add_negative_keywords", {"campaign_id": campaign_id, "keywords": keywords, "message": msg})

    operations = []
    for keyword_text in keywords:
        operation = client.get_type("CampaignCriterionOperation")
        criterion = operation.create
        criterion.campaign = campaign_resource
        criterion.negative = True
        criterion.keyword.text = keyword_text
        criterion.keyword.match_type = client.enums.KeywordMatchTypeEnum.BROAD
        operations.append(operation)

    service = client.get_service("CampaignCriterionService")
    response = service.mutate_campaign_criteria(
        customer_id=account_id,
        operations=operations,
    )
    result_resources = [r.resource_name for r in response.results]
    return result_json("success", "add_negative_keywords", {
        "campaign_id": campaign_id,
        "keywords_added": keywords,
        "count": len(keywords),
        "resource_names": result_resources,
        "account_id": account_id
    })


def add_keywords(client, account_id, adgroup_id, keywords, confirm=False):
    """Add new keywords to an ad group."""
    account_id = clean_account_id(account_id)
    adgroup_resource = client.get_service("AdGroupService").ad_group_path(account_id, adgroup_id)

    if not confirm:
        msg = f"[DRY-RUN] Would add {len(keywords)} keywords to ad group {adgroup_id}:"
        print(msg)
        for kw in keywords:
            print(f"  - {kw}")
        return result_json("dry_run", "add_keywords", {"adgroup_id": adgroup_id, "keywords": keywords, "message": msg})

    operations = []
    for keyword_text in keywords:
        operation = client.get_type("AdGroupCriterionOperation")
        criterion = operation.create
        criterion.ad_group = adgroup_resource
        criterion.keyword.text = keyword_text
        criterion.keyword.match_type = client.enums.KeywordMatchTypeEnum.BROAD
        operations.append(operation)

    service = client.get_service("AdGroupCriterionService")
    response = service.mutate_ad_group_criteria(
        customer_id=account_id,
        operations=operations,
    )
    result_resources = [r.resource_name for r in response.results]
    return result_json("success", "add_keywords", {
        "adgroup_id": adgroup_id,
        "keywords_added": keywords,
        "count": len(keywords),
        "resource_names": result_resources,
        "account_id": account_id
    })


def set_bid_modifier(client, account_id, campaign_id, criterion_type, modifier_value, confirm=False):
    """Set bid modifier for device/location/schedule."""
    account_id = clean_account_id(account_id)
    campaign_resource = client.get_service("CampaignService").campaign_path(account_id, campaign_id)

    # Map criterion types
    DEVICE_MAP = {
        "mobile": client.enums.DeviceEnum.Mobile,
        "desktop": client.enums.DeviceEnum.Desktop,
        "tablet": client.enums.DeviceEnum.Tablet,
    }
    criterion_type_lower = criterion_type.lower()
    criterion = None
    if criterion_type_lower in DEVICE_MAP:
        criterion = client.get_type("CampaignCriterionOperation")
        criterion.create.campaign = campaign_resource
        criterion.create.device.device_type = DEVICE_MAP[criterion_type_lower]
        criterion.create.bid_modifier.value = float(modifier_value)
    else:
        return result_json("error", "set_bid_modifier", {
            "campaign_id": campaign_id,
            "criterion_type": criterion_type,
            "error": f"Unsupported criterion type: {criterion_type}. Use: mobile, desktop, tablet"
        })

    if not confirm:
        msg = f"[DRY-RUN] Would set bid modifier for {criterion_type} on campaign {campaign_id} to {modifier_value}"
        print(msg)
        return result_json("dry_run", "set_bid_modifier", {"campaign_id": campaign_id, "criterion_type": criterion_type, "modifier": modifier_value, "message": msg})

    service = client.get_service("CampaignCriterionService")
    response = service.mutate_campaign_criteria(
        customer_id=account_id,
        operations=[criterion],
    )
    return result_json("success", "set_bid_modifier", {
        "campaign_id": campaign_id,
        "criterion_type": criterion_type,
        "modifier_value": float(modifier_value),
        "resource_name": response.results[0].resource_name if response.results else None,
        "account_id": account_id
    })


def main():
    parser = argparse.ArgumentParser(description='Google Ads Mutations (write operations)')
    parser.add_argument('--account', required=True, help='Account ID (with or without dashes)')
    parser.add_argument('--confirm', action='store_true', help='Actually execute (default: dry-run)')

    subparsers = parser.add_subparsers(dest='command', help='Mutation command')

    # pause-campaign
    p = subparsers.add_parser('pause-campaign', help='Pause a campaign')
    p.add_argument('campaign_id', help='Campaign ID')

    # resume-campaign
    p = subparsers.add_parser('resume-campaign', help='Resume a campaign')
    p.add_argument('campaign_id', help='Campaign ID')

    # pause-adgroup
    p = subparsers.add_parser('pause-adgroup', help='Pause an ad group')
    p.add_argument('adgroup_id', help='Ad Group ID')

    # resume-adgroup
    p = subparsers.add_parser('resume-adgroup', help='Resume an ad group')
    p.add_argument('adgroup_id', help='Ad Group ID')

    # pause-ad
    p = subparsers.add_parser('pause-ad', help='Pause a specific ad')
    p.add_argument('adgroup_id', help='Ad Group ID')
    p.add_argument('ad_id', help='Ad ID')

    # resume-ad
    p = subparsers.add_parser('resume-ad', help='Resume a specific ad')
    p.add_argument('adgroup_id', help='Ad Group ID')
    p.add_argument('ad_id', help='Ad ID')

    # set-budget
    p = subparsers.add_parser('set-budget', help='Update campaign budget')
    p.add_argument('campaign_id', help='Campaign ID')
    p.add_argument('amount_micros', type=int, help='Budget in micros (e.g. 50000000 = 50K)')

    # add-negative-keywords
    p = subparsers.add_parser('add-negative-keywords', help='Add negative keywords')
    p.add_argument('campaign_id', help='Campaign ID')
    p.add_argument('keywords', nargs='+', help='Keywords to add as negatives')

    # add-keywords
    p = subparsers.add_parser('add-keywords', help='Add new keywords to ad group')
    p.add_argument('adgroup_id', help='Ad Group ID')
    p.add_argument('keywords', nargs='+', help='Keywords to add')

    # set-bid-modifier
    p = subparsers.add_parser('set-bid-modifier', help='Set bid modifier for device/location')
    p.add_argument('campaign_id', help='Campaign ID')
    p.add_argument('criterion_type', help='Criterion type: mobile, desktop, tablet')
    p.add_argument('modifier_value', type=float, help='Bid modifier value (e.g. 0.7 for -30%%, 1.3 for +30%%)')

    args = parser.parse_args()

    if not args.command:
        parser.print_help()
        sys.exit(1)

    try:
        client = get_client()

        if args.command == 'pause-campaign':
            pause_campaign(client, args.account, args.campaign_id, args.confirm)
        elif args.command == 'resume-campaign':
            resume_campaign(client, args.account, args.campaign_id, args.confirm)
        elif args.command == 'pause-adgroup':
            pause_adgroup(client, args.account, args.adgroup_id, args.confirm)
        elif args.command == 'resume-adgroup':
            resume_adgroup(client, args.account, args.adgroup_id, args.confirm)
        elif args.command == 'pause-ad':
            pause_ad(client, args.account, args.adgroup_id, args.ad_id, args.confirm)
        elif args.command == 'resume-ad':
            resume_ad(client, args.account, args.adgroup_id, args.ad_id, args.confirm)
        elif args.command == 'set-budget':
            set_budget(client, args.account, args.campaign_id, args.amount_micros, args.confirm)
        elif args.command == 'add-negative-keywords':
            add_negative_keywords(client, args.account, args.campaign_id, args.keywords, args.confirm)
        elif args.command == 'add-keywords':
            add_keywords(client, args.account, args.adgroup_id, args.keywords, args.confirm)
        elif args.command == 'set-bid-modifier':
            set_bid_modifier(client, args.account, args.campaign_id, args.criterion_type, args.modifier_value, args.confirm)
        else:
            result_json("error", "unknown_command", {"command": args.command})
            sys.exit(1)
    except GoogleAdsException as e:
        result_json("error", "google_ads_api_error", {"error": str(e)})
        sys.exit(1)
    except Exception as e:
        result_json("error", "execution_error", {"error": str(e)})
        sys.exit(1)


if __name__ == '__main__':
    main()
