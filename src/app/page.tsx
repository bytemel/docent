import { ArrowRight, CheckCircle, Play } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import DirectionPlate from "@/components/landing/DirectionPlate";
import { examplePlate } from "@/components/landing/examplePlate";
import HearExample from "@/components/landing/HearExample";
import PaceTable from "@/components/landing/PaceTable";
import Plates from "@/components/landing/Plates";
import RegisterOffline from "@/components/landing/RegisterOffline";
import ResponsivePlayer from "@/components/landing/ResponsivePlayer";
import RouteSketch from "@/components/landing/RouteSketch";
import SavedRoutes from "@/components/landing/SavedRoutes";
import Travellers from "@/components/landing/Travellers";
import { EXAMPLE_DOC } from "@/lib/example";
import { encodeDoc } from "@/lib/share";
import { landing } from "@/strings/common";
import SiteFooter from "@/components/site/SiteFooter";
import SiteHeader from "@/components/site/SiteHeader";

const encoded = encodeDoc(EXAMPLE_DOC);
const exampleHref = `/r?d=${encoded}`;
const { plate, spoken, lastLeg, lastLegMeters, total } = examplePlate();

function Section({ children, tone = "bg", id }: { children: React.ReactNode; tone?: "bg" | "surface" | "sign"; id?: string }) {
  const bg = tone === "surface" ? "bg-surface" : tone === "sign" ? "bg-sign text-sign-ink" : "";
  return (
    <section id={id} className={`${bg} ${tone === "bg" ? "border-t border-line" : ""}`}>
      <div className="mx-auto w-full max-w-6xl px-5 py-20 sm:px-8 lg:py-28">{children}</div>
    </section>
  );
}

function H2({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <h2 className={`text-[2.1rem] font-black leading-[1.04] tracking-[-0.02em] text-balance sm:text-[3.25rem] ${className}`}>
      {children}
    </h2>
  );
}

export default function Home() {
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-6xl gap-10 px-5 pb-16 pt-8 sm:px-8 lg:min-h-[min(calc(100svh-4rem),52.5rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-14 lg:pb-20">
          <div className="flex min-w-0 flex-col gap-7 lg:py-10">
            <div>
              <h1 className="text-[2.5rem] font-black leading-[1.02] tracking-[-0.025em] text-balance min-[400px]:text-[2.85rem] sm:text-[3.6rem] xl:text-[4.25rem]">
                {landing.headline}
              </h1>
              <p className="mt-4 max-w-[36ch] text-lg leading-relaxed text-pretty text-ink-2 sm:text-xl">{landing.subtext}</p>
            </div>
            <Plates />
            <SavedRoutes />
          </div>
          <figure className="relative hidden h-[min(80svh,47.5rem)] min-h-[35rem] overflow-hidden rounded-[1.125rem] border border-line bg-surface-2 shadow-float lg:block">
            <RouteSketch doc={EXAMPLE_DOC} width={640} height={760} stroke={6} className="absolute inset-0 h-full w-full p-10 opacity-40" />
            <div className="absolute inset-0" role="region" aria-label={landing.exampleFrameLabel}>
              <ResponsivePlayer when="wide" />
            </div>
          </figure>
        </section>
        <RegisterOffline />

        <Section>
          <div className="grid gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16">
            <div>
              <H2 className="max-w-[16ch]">{landing.pin.title}</H2>
              <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-pretty text-ink-2">{landing.pin.body}</p>
            </div>
            <ul className="flex flex-col gap-7 lg:pt-3">
              {landing.pin.quotes.map((q) => (
                <li key={q.text}>
                  <p className="text-[1.6rem] font-extrabold leading-tight tracking-[-0.015em] text-balance sm:text-[2rem]">
                    <span className="text-accent-text">&ldquo;</span>
                    {q.text}
                    <span className="text-accent-text">&rdquo;</span>
                  </p>
                  {q.gloss ? <p className="mt-1.5 text-[0.9375rem] text-ink-3">{q.gloss}</p> : null}
                </li>
              ))}
            </ul>
          </div>
        </Section>

        <Section tone="sign">
          <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-16">
            <div>
              <H2 className="max-w-[15ch]">{landing.voice.title}</H2>
              <p className="mt-5 max-w-[44ch] text-lg leading-relaxed text-pretty opacity-80">{landing.voice.body}</p>
              <div className="mt-8">
                <HearExample lines={spoken} />
              </div>
            </div>
            <div>
              <DirectionPlate now={plate[0]} next={plate.slice(1)} label={landing.voice.title} />
              <p className="mt-3 px-1 text-sm opacity-70">
                {landing.voice.caption(lastLeg.from.label ?? "", lastLeg.to.label ?? "")}
              </p>
            </div>
          </div>
        </Section>

        <Section>
          <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
            <div>
              <H2 className="max-w-[14ch]">{landing.move.title}</H2>
              <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-pretty text-ink-2">{landing.move.body}</p>
            </div>
            <PaceTable meters={lastLegMeters} />
          </div>
        </Section>

        <Section tone="surface">
          <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
            <div className="relative h-[70svh] max-h-[38.75rem] min-h-[27.5rem] overflow-hidden rounded-[1.125rem] border border-line bg-surface-2 lg:order-2 lg:h-[35rem]">
              <RouteSketch doc={EXAMPLE_DOC} fromM={total - 1150} width={640} height={640} stroke={9} landmarks className="absolute inset-0 h-full w-full p-10" />
              <div className="absolute inset-0 lg:hidden" role="region" aria-label={landing.exampleFrameLabel}>
                <ResponsivePlayer when="narrow" />
              </div>
              <Link href={exampleHref} className="btn btn-sign btn-lg absolute bottom-5 left-5 hidden shadow-float lg:inline-flex">
                <Play size={20} weight="fill" aria-hidden />
                {landing.example}
              </Link>
            </div>
            <div>
              <H2 className="max-w-[16ch]">{landing.shareStory.title}</H2>
              <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-pretty text-ink-2">{landing.shareStory.body}</p>
              <ul className="mt-7 flex flex-col gap-3">
                {landing.shareStory.points.map((p) => (
                  <li key={p} className="flex gap-3 text-[1.0625rem] font-semibold text-pretty">
                    <CheckCircle size={24} weight="fill" className="mt-px shrink-0 text-ink" aria-hidden />
                    {p}
                  </li>
                ))}
              </ul>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href={landing.share.href} className="btn btn-sign btn-lg">
                  {landing.share.title}
                  <ArrowRight size={20} weight="bold" aria-hidden />
                </Link>
                <Link href={exampleHref} className="btn btn-lg lg:hidden">
                  <Play size={20} weight="fill" aria-hidden />
                  {landing.example}
                </Link>
              </div>
            </div>
          </div>
        </Section>

        <Section>
          <H2 className="max-w-[16ch]">{landing.travellers.title}</H2>
          <p className="mt-5 max-w-[52ch] text-lg leading-relaxed text-pretty text-ink-2">{landing.travellers.body}</p>
          <div className="mt-10">
            <Travellers />
          </div>
        </Section>

        <Section tone="surface">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
            <div>
              <H2 className="max-w-[14ch]">{landing.phones.title}</H2>
              <p className="mt-10 flex flex-wrap items-baseline gap-x-3">
                <span className="text-[3.5rem] font-black leading-none tracking-[-0.03em] tabular-nums sm:text-[4.5rem]">
                  {encoded.length.toLocaleString("en-GB")}
                </span>
                <span className="text-2xl font-extrabold">{landing.phones.charsUnit}</span>
              </p>
              <p className="mt-3 max-w-[38ch] text-[0.9375rem] leading-relaxed text-ink-2">{landing.phones.charsBody}</p>
            </div>
            <dl className="grid content-start gap-x-10 gap-y-9 sm:grid-cols-2 lg:pt-3">
              {landing.phones.facts.map((f) => (
                <div key={f.title} className="border-t border-line pt-4">
                  <dt className="text-xl font-extrabold">{f.title}</dt>
                  <dd className="mt-1.5 leading-relaxed text-pretty text-ink-2">{f.body}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Section>

        <Section>
          <H2>{landing.closing.title}</H2>
          <div className="mt-8">
            <Plates ask={false} size="md" />
          </div>
        </Section>
      </main>

      <SiteFooter />
    </div>
  );
}
