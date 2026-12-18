import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/server/api/http";
import { requireUser } from "@/server/security/auth";

const SAMPLE_CSV = [
  "client,site_name,url,platform,ownership,admin_url,vault_ref,registrar,dns,repo,branch,domain_expiry,ssl_expiry,hosting_expiry",
  "Northstar Logistics,Northstar Freight Main,https://northstarfreight.com,WordPress,company_managed,https://northstarfreight.com/wp-admin,1pw://WebOps/northstar-wp-admin,Cloudflare,Cloudflare,https://github.com/northstar-org/northstar-wp,main,2027-05-15,2027-02-10,2027-03-08",
  "Vela Commerce,Vela Seasonal Pop-Up,https://vela-popup-demo.example,Shopify,client_owned,https://admin.shopify.com/store/vela-popup,,GoDaddy,Shopify DNS,https://github.com/vela-commerce/popup-theme,main,2027-08-01,2027-04-20,",
  "Horizon Bio,Horizon Research Hub,https://horizonbio-demo.example,Custom,company_managed,https://horizonbio-demo.example/admin,vault://company/horizon/admin,Namecheap,Cloudflare,https://github.com/horizon-bio/web-app,production,2027-06-12,2027-03-01,2027-04-01",
].join("\n");

export async function GET() {
  try {
    await requireUser();
    return new NextResponse(SAMPLE_CSV, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="opspulse-sample-websites.csv"',
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
