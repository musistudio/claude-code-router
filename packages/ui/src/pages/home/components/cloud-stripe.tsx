import { useEffect, useRef, useState } from "react";
import { ExternalLink, LoaderCircle, RefreshCw } from "lucide-react";
import { paymentFailureMessage, type StripeOrder, validTopup } from "@miwu/core/contracts/cloud";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type CloudPanelProps, formatCloudAmount, useCloudLabel } from "../shared/cloud";

export function StripePaymentStatus({ order }: { order: StripeOrder }) {
  const l = useCloudLabel();
  return <p role="status" className="leading-6">{order.paymentIssue === "paymentDeclined"
    ? l(...paymentFailureMessage(order.paymentReason))
    : order.status === "OPEN"
    ? l("请在浏览器中完成支付。已付款的订单可能需要几分钟到账，请勿重复支付。", "Finish payment in your browser. It may take a few minutes to appear. Avoid paying twice.")
    : l("订单已关闭或正在退款，请在云端控制台查看详情。", "Order closed or refunded. Check the Cloud console for details.")}</p>;
}

export function CloudStripe({ state: { account, stripe, user }, uid, busy, run }: CloudPanelProps) {
  const l = useCloudLabel();
  const [amount, setAmount] = useState("");
  const [order, setOrder] = useState<StripeOrder>();
  const attempts = useRef(new Map<string, string>());
  async function check() {
    if (!order || busy || order.status !== "OPEN") return;
    const result = await run({ action: "stripeStatus", uid, orderId: order.id });
    if (result.ok) setOrder(result.order);
  }
  useEffect(() => {
    if (order?.status !== "OPEN") return;
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [order, busy, run]);
  if (!account || account.sharedQuota || !stripe) return null;
  const { currency } = account;
  if (order) return (
    <div className="space-y-4 text-sm">
      <div className="text-2xl font-semibold tabular-nums">{formatCloudAmount(order.amount)} {order.currency}</div>
      <StripePaymentStatus order={order} />
      <p className="break-all font-mono text-xs text-muted-foreground">{order.id}</p>
      {order.status === "OPEN" && <Button className="h-9 w-full rounded-lg" disabled={busy} onClick={() => void check()}>
        <RefreshCw size={15} className={busy ? "animate-spin" : ""} />{l("核对支付结果", "Check payment")}
      </Button>}
    </div>
  );
  const valid = validTopup(amount, stripe);
  return (
    <form className="space-y-4" onSubmit={async event => {
      event.preventDefault();
      if (busy || !valid) return;
      // Retry an uncertain submission with the original order key.
      const idempotencyKey = attempts.current.get(amount) ?? crypto.randomUUID();
      attempts.current.set(amount, idempotencyKey);
      const result = await run({ action: "stripeCheckout", uid, amount, currency, idempotencyKey });
      if (result.ok) setOrder(result.order);
    }}>
      <p className="break-all text-sm text-muted-foreground">{l("个人钱包", "Personal wallet")} · {user?.email}</p>
      <label className="block space-y-2 text-sm font-medium">
        <span>{l("充值金额", "Amount")} · {currency}</span>
        <Input inputMode="decimal" autoComplete="off" className="h-10 rounded-lg tabular-nums" value={amount}
          disabled={busy} maxLength={9} placeholder="0.00" aria-invalid={!!amount && !valid}
          aria-describedby="stripe-limits" onChange={e => setAmount(e.target.value)} />
      </label>
      <p id="stripe-limits" className="text-xs text-muted-foreground">
        {formatCloudAmount(stripe.minimum)} – {formatCloudAmount(stripe.maximum)} {currency}
        {stripe.bonusBps !== "0" && " · " + l("额外赠送 ", "Bonus ") + Number(stripe.bonusBps) / 100 + "%"}
      </p>
      <Button className="h-9 w-full rounded-lg" disabled={busy || !valid} type="submit">
        {busy ? <LoaderCircle className="size-4 animate-spin" /> : <ExternalLink size={15} />}
        {l("前往 Stripe 支付", "Continue to Stripe")}
      </Button>
    </form>
  );
}
