import type { Metadata } from "next";
import { format, parseISO } from "date-fns";
import { CheckCircle2, Clock, Lock, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmReturn, getPayView, type PayView } from "@/lib/server/payments";
import { exactMoney } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay invoice", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ session_id?: string | string[]; problem?: string }> };

async function load({ params, searchParams }: Props) {
  const { token } = await params;
  const q = await searchParams;
  try {
    // Back from Stripe: confirm now. If Stripe can't be reached, the webhook or the daily check records it.
    if (typeof q.session_id === "string") await confirmReturn(token, q.session_id).catch((e) => console.error("return check failed", (e as Error).message));
    return { token, view: await getPayView(token), returned: !!q.session_id, problem: !!q.problem };
  } catch (e) {
    console.error("pay page failed", (e as Error).message);
    return { token, view: null, returned: false, problem: true };
  }
}

function Notice({ icon: Icon, tone, title, children }: { icon: typeof Lock; tone: string; title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6 flex items-start gap-3 rounded-xl border px-4 py-3.5" role="status">
      <Icon className={`mt-0.5 size-5 shrink-0 ${tone}`} />
      <div><div className="text-sm font-medium">{title}</div><p className="mt-0.5 text-[13px] text-muted-foreground">{children}</p></div>
    </div>
  );
}

function Status({ view, returned }: { view: PayView; returned: boolean }) {
  const name = view.business.name;
  if (view.state === "paid") return <Notice icon={CheckCircle2} tone="text-success" title={returned ? "Payment received. Thank you!" : "This invoice is paid"}>{name} has been notified. You can close this page.</Notice>;
  if (view.state === "processing") return <Notice icon={Clock} tone="text-warning" title="Your bank payment is on its way">It can take a few business days to clear. There&apos;s nothing else you need to do.</Notice>;
  if (view.state === "cancelled") return <Notice icon={XCircle} tone="text-muted-foreground" title="This invoice was cancelled">Nothing is due. Contact {name} if you have a question.</Notice>;
  return <Notice icon={XCircle} tone="text-muted-foreground" title="Online payment isn't available right now">Contact {name} to arrange another way to pay.</Notice>;
}

export default async function PayPage(props: Props) {
  const { token, view, returned, problem } = await load(props);
  if (!view) {
    return (
      <main className="flex min-h-svh items-center justify-center px-4 py-12">
        <div className="surface glass w-full max-w-md rounded-2xl border p-7 text-center">
          <h1 className="text-[19px] font-semibold tracking-[-0.02em]">{problem ? "This page couldn't load" : "This payment link isn't valid"}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{problem ? "Try again in a few minutes." : "Check that you opened the full link from your invoice email, or ask the sender for a new one."}</p>
        </div>
      </main>
    );
  }
  const { invoice: i, business } = view;
  const money = (v: number) => exactMoney(v, business.currency);
  const subtotal = i.items.reduce((s, it) => s + it.quantity * it.unit_price, 0);
  const balance = Math.max(0, i.total - i.amount_paid);
  return (
    <main className="flex min-h-svh flex-col items-center justify-center px-4 py-12">
      <div className="surface glass w-full max-w-md rounded-2xl border p-6 sm:p-7">
        {view.testMode && <p className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Test mode: no real money will move.</p>}
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- owner-supplied logo from any host */}
          {business.logo_url && /^(https:|data:image\/)/.test(business.logo_url) && <img src={business.logo_url} alt="" className="size-9 rounded-lg object-contain" />}
          <div className="min-w-0"><div className="truncate text-sm font-semibold">{business.name}</div><div className="text-xs text-muted-foreground">Invoice {i.number}</div></div>
        </div>
        <h1 className="mt-6 text-[13px] font-medium text-muted-foreground">{view.state === "paid" ? "Paid" : "Amount due"}</h1>
        <div className="tabular mt-0.5 text-[34px] font-semibold leading-tight tracking-[-0.03em]">{money(view.state === "paid" ? i.total : balance)}</div>
        <p className="mt-1 text-[13px] text-muted-foreground">Due {format(parseISO(i.due_date), "MMMM d, yyyy")}</p>

        {view.state === "payable" ? (
          <form method="post" action={`/api/pay/${token}`} className="mt-6">
            {returned && <p className="mb-3 text-[13px] text-muted-foreground" role="status">We haven&apos;t received confirmation of a payment yet. If you just paid, refresh this page in a minute before trying again.</p>}
            {problem && <p className="mb-3 text-[13px] text-destructive" role="alert">Checkout couldn&apos;t open. Try again, or contact {business.name}.</p>}
            <Button type="submit" size="lg" className="w-full">Pay {money(balance)}</Button>
            <p className="mt-2.5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3" /> Secure checkout by Stripe</p>
          </form>
        ) : <Status view={view} returned={returned} />}

        <div className="mt-6 divide-y rounded-xl border text-[13px]">
          {i.items.map((it, n) => (
            <div key={n} className="flex justify-between gap-4 px-3.5 py-2.5"><span className="min-w-0 break-words">{it.description}{it.quantity !== 1 && <span className="text-muted-foreground"> × {it.quantity}</span>}</span><span className="tabular shrink-0">{money(it.quantity * it.unit_price)}</span></div>
          ))}
          {i.tax_rate > 0 && <div className="flex justify-between px-3.5 py-2.5 text-muted-foreground"><span>Tax {i.tax_rate}%</span><span className="tabular">{money(i.total - subtotal)}</span></div>}
          <div className="flex justify-between px-3.5 py-2.5 font-medium"><span>Total</span><span className="tabular">{money(i.total)}</span></div>
          {i.amount_paid > 0 && view.state !== "paid" && <div className="flex justify-between px-3.5 py-2.5 text-muted-foreground"><span>Already paid</span><span className="tabular">−{money(i.amount_paid)}</span></div>}
        </div>
      </div>
      <p className="mt-5 text-xs text-muted-foreground">Sent with OwnerOS</p>
    </main>
  );
}
