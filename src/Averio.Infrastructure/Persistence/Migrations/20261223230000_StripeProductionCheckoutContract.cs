using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Averio.Infrastructure.Persistence.Migrations
{
    public partial class StripeProductionCheckoutContract : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "request_frontend_base_url",
                table: "billing_checkouts",
                type: "character varying(512)",
                maxLength: 512,
                nullable: true);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Dropping the request contract is unsafe once it has been used.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM billing_checkouts WHERE contract_version >= 3)
                        OR EXISTS (SELECT 1 FROM household_subscriptions WHERE environment = 'production' AND provider = 'stripe')
                    THEN
                        RAISE EXCEPTION 'Cannot downgrade a database with production billing or contract-3 checkout history';
                    END IF;
                END $$;
                """);
            migrationBuilder.DropColumn(name: "request_frontend_base_url", table: "billing_checkouts");
        }
    }
}
