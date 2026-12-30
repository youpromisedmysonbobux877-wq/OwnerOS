"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Upload } from "lucide-react";
import { PageHeader, SectionCard } from "@/components/app/primitives";
import { RequireRole } from "@/components/providers/guards";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { OverviewPanel, AnalyticsPanel, ForecastPanel, FinanceReportsPanel } from "@/components/finance/panels";
import { InvoicesPanel } from "@/components/finance/invoices";
import { OnlinePaymentsPanel } from "@/components/finance/online-payments";
import { BankPanel } from "@/components/finance/bank";
import { ExpensesPanel } from "@/components/finance/expenses";
import { DataImport } from "@/components/import/data-import";
import { useFinanceCatchUp } from "@/lib/bank-link";
import { Connections } from "@/components/integrations/connections";

const TABS = [["overview", "Overview"], ["analytics", "Analytics"], ["forecast", "Forecast"], ["invoices", "Invoices"], ["payments", "Online payments"], ["expenses", "Expenses"], ["bank", "Bank"], ["reports", "Reports"], ["sources", "Data sources"]] as const;

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "overview";
  useFinanceCatchUp();
  const [importing, setImporting] = React.useState(false);
  return (
    <>
      <PageHeader
        title="Financial Command Center"
        description="Revenue, spending, cash, and where it's heading. OwnerOS never moves your money: clients pay your own Stripe account directly."
        actions={<Button variant="outline" size="sm" onClick={() => setImporting(true)}><Upload className="size-3.5" /> Import</Button>}
      />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/financials?tab=${t}`, { scroll: false })}>
        <div className="-mx-1 mb-4 overflow-x-auto px-1 scrollbar-thin"><TabsList>{TABS.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList></div>
        <TabsContent value="overview"><OverviewPanel /></TabsContent>
        <TabsContent value="analytics"><AnalyticsPanel /></TabsContent>
        <TabsContent value="forecast"><ForecastPanel /></TabsContent>
        <TabsContent value="invoices"><InvoicesPanel /></TabsContent>
        <TabsContent value="payments"><OnlinePaymentsPanel /></TabsContent>
        <TabsContent value="expenses"><ExpensesPanel /></TabsContent>
        <TabsContent value="bank"><BankPanel /></TabsContent>
        <TabsContent value="reports"><FinanceReportsPanel /></TabsContent>
        <TabsContent value="sources">
          <div className="grid gap-4">
            <Connections categories={["Accounting", "Payments", "Banking"]} />
            <SectionCard title="Import from a spreadsheet" description="Expenses, invoices, or monthly totals from CSV or Excel.">
              <DataImport targets={["expenses", "invoices", "financial_records"]} />
            </SectionCard>
          </div>
        </TabsContent>
      </Tabs>
      <Dialog open={importing} onOpenChange={setImporting}>
        <DialogContent wide>
          <DialogHeader><DialogTitle>Import financial data</DialogTitle><DialogDescription>Imported rows are labeled “Imported” so they're never confused with connected data.</DialogDescription></DialogHeader>
          <DataImport targets={["expenses", "invoices", "financial_records"]} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function FinancialsPage() {
  return <RequireRole roles={["owner"]}><React.Suspense><Inner /></React.Suspense></RequireRole>;
}
