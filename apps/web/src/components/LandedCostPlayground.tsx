import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const API_BASE = "https://api.muchasbananas.com";

interface MoneyOut {
  amount: number;
  currency: string;
  decimals: number;
}

interface QuoteApiResponse {
  basis: string;
  rulesetVersion: string;
  effectiveAt: string;
  incoterms: string;
  currency: string;
  lines: Array<{
    id: string;
    hs6: string | null;
    nationalCode: string | null;
    originCountry: string | null;
    customsValueNet: MoneyOut;
    allocatedShipping: MoneyOut;
    dutyRatePct: number | null;
    dutyMethod: string;
    duty: MoneyOut;
    importTaxRatePct: number;
    importTax: MoneyOut;
    salesVat?: MoneyOut;
    lineLandedTotal: MoneyOut;
  }>;
  totals: {
    subtotalBeforeDiscount: MoneyOut;
    discount: MoneyOut;
    subtotal: MoneyOut;
    originVatStripped: MoneyOut;
    shipping: MoneyOut;
    duty: MoneyOut;
    unionHandlingFee: MoneyOut;
    importTax: MoneyOut;
    salesVat?: MoneyOut;
    checkoutTotal: MoneyOut;
    dueOnDelivery: MoneyOut;
    landedTotal: MoneyOut;
  };
  trace: Array<{
    step: string;
    description: string;
    citation?: string;
    sourceUrl?: string;
    readDate?: string;
  }>;
  unknowns: Array<{
    code: string;
    message: string;
    severity: string;
  }>;
}

function fmt(m: MoneyOut): string {
  const value = m.decimals === 0 ? m.amount : m.amount / 10 ** m.decimals;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: m.currency,
    minimumFractionDigits: m.decimals,
    maximumFractionDigits: m.decimals,
  }).format(value);
}

const PRESETS = [
  {
    label: "CH -> DE (B2C, Swiss-origin goods)",
    origin: "CH",
    destination: "DE",
    itemOrigin: "CH",
    hs6: "900490",
    currency: "EUR",
    unitPrice: "220",
    discount: "20",
    shipping: "12",
    incoterms: "DDP",
    taxMode: "net",
  },
  {
    label: "EU low-value import (B2C)",
    origin: "CN",
    destination: "DE",
    itemOrigin: "CN",
    hs6: "900410",
    currency: "EUR",
    unitPrice: "120",
    discount: "0",
    shipping: "10",
    incoterms: "DDP",
    taxMode: "net",
  },
  {
    label: "CN-origin goods -> US",
    origin: "CH",
    destination: "US",
    itemOrigin: "CN",
    hs6: "900410",
    currency: "USD",
    unitPrice: "180",
    discount: "0",
    shipping: "25",
    incoterms: "DDP",
    taxMode: "net",
  },
] as const;

export function LandedCostPlayground() {
  const [origin, setOrigin] = useState("CH");
  const [destination, setDestination] = useState("DE");
  const [itemOrigin, setItemOrigin] = useState("CH");
  const [hs6, setHs6] = useState("900490");
  const [currency, setCurrency] = useState("EUR");
  const [unitPrice, setUnitPrice] = useState("220");
  const [discount, setDiscount] = useState("20");
  const [shipping, setShipping] = useState("12");
  const [incoterms, setIncoterms] = useState("DDP");
  const [taxMode, setTaxMode] = useState("net");
  const [buyerType, setBuyerType] = useState("B2C");
  const [gbSellerVatRegistered, setGbSellerVatRegistered] = useState("unknown");
  const [buyerVatNumber, setBuyerVatNumber] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QuoteApiResponse | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const zeroDec = currency === "JPY" || currency === "KRW";
  const mult = zeroDec ? 1 : 100;

  const requestPayload = {
    asOf: "2026-12-05",
    origin: { country: origin, ...(origin === "CH" ? { originVatRate: 8.1 } : {}) },
    destination: { country: destination, region: null },
    incoterms,
    buyerType,
    currency,
    ...(destination === "GB" && gbSellerVatRegistered !== "unknown"
      ? { gbSellerVatRegistered: gbSellerVatRegistered === "yes" }
      : {}),
    ...(buyerType === "B2B" && buyerVatNumber.trim()
      ? { buyerIdsProvided: { vat_number: buyerVatNumber.trim() } }
      : {}),
    ...(Number(discount) > 0
      ? { discount: { amount: Math.round(Number(discount) * mult), currency } }
      : {}),
    ...(Number(shipping) > 0
      ? { shipping: { amount: Math.round(Number(shipping) * mult), currency } }
      : {}),
    items: [
      {
        id: "line_1",
        hs6,
        originCountry: itemOrigin,
        quantity: 1,
        unitPrice: { amount: Math.round(Number(unitPrice || 0) * mult), currency },
        taxMode,
      },
    ],
  };

  async function runQuote() {
    setLoading(true);
    setError(null);
    const t0 = performance.now();
    try {
      const res = await fetch(`${API_BASE}/v1/customs/quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestPayload),
      });
      const json = await res.json();
      setLatencyMs(Math.round(performance.now() - t0));
      if (!res.ok) {
        setError(json.message ?? `HTTP ${res.status}`);
        setResult(null);
      } else {
        setResult(json as QuoteApiResponse);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  function applyPreset(preset: (typeof PRESETS)[number]) {
    setOrigin(preset.origin);
    setDestination(preset.destination);
    setItemOrigin(preset.itemOrigin);
    setHs6(preset.hs6);
    setCurrency(preset.currency);
    setUnitPrice(preset.unitPrice);
    setDiscount(preset.discount);
    setShipping(preset.shipping);
    setIncoterms(preset.incoterms);
    setTaxMode(preset.taxMode);
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Interactive Landed-Cost Playground</CardTitle>
            <CardDescription>
              Calls live <code className="font-mono text-xs">POST {API_BASE}/v1/customs/quote</code>{" "}
              at the Cloudflare Edge.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <Button
                key={p.label}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => applyPreset(p)}
              >
                {p.label}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label htmlFor="origin">Ship From</Label>
            <Select value={origin} onValueChange={setOrigin}>
              <SelectTrigger id="origin">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="CH">Switzerland (CH)</SelectItem>
                <SelectItem value="DE">Germany (DE)</SelectItem>
                <SelectItem value="GB">United Kingdom (GB)</SelectItem>
                <SelectItem value="US">United States (US)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="destination">Destination</Label>
            <Select value={destination} onValueChange={setDestination}>
              <SelectTrigger id="destination">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DE">Germany (DE · EU)</SelectItem>
                <SelectItem value="FR">France (FR · EU)</SelectItem>
                <SelectItem value="GB">United Kingdom (GB)</SelectItem>
                <SelectItem value="US">United States (US)</SelectItem>
                <SelectItem value="JP">Japan (JP)</SelectItem>
                <SelectItem value="CA">Canada (CA)</SelectItem>
                <SelectItem value="SG">Singapore (SG)</SelectItem>
                <SelectItem value="CH">Switzerland (CH)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="itemOrigin">Item Origin</Label>
            <Select value={itemOrigin} onValueChange={setItemOrigin}>
              <SelectTrigger id="itemOrigin">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="CH">Switzerland (CH)</SelectItem>
                <SelectItem value="CN">China (CN)</SelectItem>
                <SelectItem value="DE">Germany (DE)</SelectItem>
                <SelectItem value="IT">Italy (IT)</SelectItem>
                <SelectItem value="US">United States (US)</SelectItem>
                <SelectItem value="JP">Japan (JP)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="hs6">HS6 Code</Label>
            <Select value={hs6} onValueChange={setHs6}>
              <SelectTrigger id="hs6">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="900490">900490 · Rx Spectacles</SelectItem>
                <SelectItem value="900410">900410 · Sunglasses</SelectItem>
                <SelectItem value="900150">900150 · Rx Lenses</SelectItem>
                <SelectItem value="900311">900311 · Plastic Frames</SelectItem>
                <SelectItem value="610910">610910 · Cotton T-Shirts</SelectItem>
                <SelectItem value="851713">851713 · Smartphones</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="incoterms">Incoterms</Label>
            <Select value={incoterms} onValueChange={setIncoterms}>
              <SelectTrigger id="incoterms">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DDP">DDP (Delivered Duty Paid)</SelectItem>
                <SelectItem value="DAP">DAP (Due on Delivery)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="buyerType">Buyer</Label>
            <Select value={buyerType} onValueChange={setBuyerType}>
              <SelectTrigger id="buyerType">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="B2C">B2C (consumer)</SelectItem>
                <SelectItem value="B2B">B2B (business)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {buyerType === "B2B" && (
            <div className="space-y-1.5">
              <Label htmlFor="buyerVatNumber">Buyer VAT number</Label>
              <Input
                id="buyerVatNumber"
                value={buyerVatNumber}
                placeholder="buyerIdsProvided.vat_number"
                onChange={(e) => setBuyerVatNumber(e.target.value)}
              />
            </div>
          )}

          {destination === "GB" && (
            <div className="space-y-1.5">
              <Label htmlFor="gbSellerVatRegistered">Seller UK VAT-registered</Label>
              <Select value={gbSellerVatRegistered} onValueChange={setGbSellerVatRegistered}>
                <SelectTrigger id="gbSellerVatRegistered">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unknown">Not stated</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                  <SelectItem value="no">No</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="currency">Currency</Label>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger id="currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="EUR">EUR</SelectItem>
                <SelectItem value="USD">USD</SelectItem>
                <SelectItem value="GBP">GBP</SelectItem>
                <SelectItem value="CHF">CHF</SelectItem>
                <SelectItem value="JPY">JPY</SelectItem>
                <SelectItem value="CAD">CAD</SelectItem>
                <SelectItem value="SGD">SGD</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="unitPrice">Unit Price ({currency})</Label>
            <Input
              id="unitPrice"
              type="number"
              min="0"
              step="any"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="discount">Discount ({currency})</Label>
            <Input
              id="discount"
              type="number"
              min="0"
              step="any"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="shipping">Shipping ({currency})</Label>
            <Input
              id="shipping"
              type="number"
              min="0"
              step="any"
              value={shipping}
              onChange={(e) => setShipping(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="taxMode">Price Tax Mode</Label>
            <Select value={taxMode} onValueChange={setTaxMode}>
              <SelectTrigger id="taxMode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="net">Net (Excl. VAT)</SelectItem>
                <SelectItem value="gross">Gross (Strip Origin VAT)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button type="button" onClick={runQuote} disabled={loading}>
            {loading ? "Calculating..." : "Calculate Landed Cost"}
          </Button>
          {latencyMs !== null && (
            <Badge variant="secondary" className="font-mono text-xs">
              {latencyMs} ms
            </Badge>
          )}
          {result && (
            <Badge variant="outline" className="font-mono text-xs">
              basis: {result.basis} · v{result.rulesetVersion}
            </Badge>
          )}
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertTitle>Request failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Tabs
          defaultValue={result ? "breakdown" : "request"}
          value={result ? undefined : "request"}
        >
          <TabsList>
            <TabsTrigger value="breakdown" disabled={!result}>
              Breakdown
            </TabsTrigger>
            <TabsTrigger value="trace" disabled={!result}>
              Citations ({result?.trace.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="request">Request JSON</TabsTrigger>
            <TabsTrigger value="response" disabled={!result}>
              Response JSON
            </TabsTrigger>
          </TabsList>

          {result && (
            <TabsContent value="breakdown" className="mt-4 space-y-4">
              {result.unknowns.length > 0 && (
                <Alert>
                  <AlertTitle>Explicit Unknowns ({result.unknowns.length})</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4 space-y-1 text-xs mt-1">
                      {result.unknowns.map((u) => (
                        <li key={u.code}>
                          <span className="font-mono font-medium">{u.code}</span>: {u.message}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Customs Duty</p>
                  <p className="mt-1 text-lg font-semibold font-mono">{fmt(result.totals.duty)}</p>
                  <p className="text-[11px] text-muted-foreground font-mono">
                    {result.lines[0]?.dutyMethod}
                  </p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">VAT / GST</p>
                  {(result.totals.salesVat?.amount ?? 0) > 0 && (
                    <p className="mt-1 text-lg font-semibold font-mono">
                      {fmt(result.totals.salesVat as MoneyOut)}
                      <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                        VAT on the sale (at checkout)
                      </span>
                    </p>
                  )}
                  {((result.totals.salesVat?.amount ?? 0) === 0 ||
                    result.totals.importTax.amount > 0) && (
                    <p className="mt-1 text-lg font-semibold font-mono">
                      {fmt(result.totals.importTax)}
                      <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                        import VAT
                      </span>
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground font-mono">
                    {result.lines[0]?.importTaxRatePct ?? 0}%
                  </p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Checkout Total</p>
                  <p className="mt-1 text-lg font-semibold font-mono">
                    {fmt(result.totals.checkoutTotal)}
                  </p>
                  <p className="text-[11px] text-muted-foreground font-mono">{result.incoterms}</p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Due on Delivery</p>
                  <p className="mt-1 text-lg font-semibold font-mono">
                    {fmt(result.totals.dueOnDelivery)}
                  </p>
                  <p className="text-[11px] text-muted-foreground font-mono">
                    Landed: {fmt(result.totals.landedTotal)}
                  </p>
                </div>
              </div>

              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>HS6</TableHead>
                      <TableHead>Origin</TableHead>
                      <TableHead className="text-right">Customs Net</TableHead>
                      <TableHead className="text-right">Shipping</TableHead>
                      <TableHead className="text-right">Duty</TableHead>
                      <TableHead className="text-right">Import Tax</TableHead>
                      <TableHead className="text-right">Line Landed</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.lines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="font-mono text-xs">{line.hs6 ?? "—"}</TableCell>
                        <TableCell className="font-mono text-xs">
                          {line.originCountry ?? "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {fmt(line.customsValueNet)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {fmt(line.allocatedShipping)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {fmt(line.duty)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {fmt({
                            ...line.importTax,
                            amount: line.importTax.amount + (line.salesVat?.amount ?? 0),
                          })}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-medium">
                          {fmt(line.lineLandedTotal)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
          )}

          {result && (
            <TabsContent value="trace" className="mt-4 space-y-2">
              {result.trace.map((t) => (
                <div
                  key={`${t.step}-${t.description}`}
                  className="rounded-md border p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {t.step}
                    </Badge>
                    {t.readDate && (
                      <span className="text-muted-foreground font-mono">read {t.readDate}</span>
                    )}
                  </div>
                  <p className="text-foreground">{t.description}</p>
                  {t.sourceUrl && (
                    <a
                      href={t.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-muted-foreground underline underline-offset-4 hover:text-foreground break-all"
                    >
                      {t.sourceUrl}
                    </a>
                  )}
                </div>
              ))}
            </TabsContent>
          )}

          <TabsContent value="request" className="mt-4">
            <pre className="overflow-x-auto rounded-md border bg-muted/40 p-4 text-xs font-mono">
              {JSON.stringify(requestPayload, null, 2)}
            </pre>
          </TabsContent>

          {result && (
            <TabsContent value="response" className="mt-4">
              <pre className="max-h-96 overflow-auto rounded-md border bg-muted/40 p-4 text-xs font-mono">
                {JSON.stringify(result, null, 2)}
              </pre>
            </TabsContent>
          )}
        </Tabs>
      </CardContent>

      <Separator />
      <CardFooter className="py-3 text-xs text-muted-foreground flex justify-between">
        <span>Integer minor-unit math · zero silent guesses</span>
        <a href="/docs" className="underline underline-offset-4 hover:text-foreground">
          Full OpenAPI 3.1 Reference
        </a>
      </CardFooter>
    </Card>
  );
}
