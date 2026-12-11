"use client";

import {
  Bank,
  Bus,
  ForkKnife,
  GasPump,
  GraduationCap,
  HandsPraying,
  Hospital,
  MapPin,
  Pill,
  Star,
  Storefront,
  type Icon,
} from "@phosphor-icons/react";
import type { LandmarkKind } from "@/lib/types";

export const KIND_ICON: Record<LandmarkKind, Icon> = {
  fuel: GasPump,
  school: GraduationCap,
  worship: HandsPraying,
  hospital: Hospital,
  pharmacy: Pill,
  bank: Bank,
  bus: Bus,
  shop: Storefront,
  food: ForkKnife,
  other: MapPin,
  host: Star,
};

export function PinContent({ kind, label }: { kind: LandmarkKind; label: string }) {
  const I = KIND_ICON[kind] ?? MapPin;
  return (
    <div className="relative flex flex-col items-center transition-opacity group-data-[clash=true]:pointer-events-none group-data-[clash=true]:opacity-0">
      <span className="flex h-8 w-8 items-center justify-center rounded-[0.625rem] border-[1.5px] border-line bg-surface text-ink shadow-float transition-transform duration-300 group-data-[near=true]:scale-125 group-data-[near=true]:border-accent-ink group-data-[near=true]:bg-accent group-data-[near=true]:text-accent-ink">
        <I size={17} weight="bold" aria-hidden="true" />
      </span>
      <span className="pointer-events-none absolute top-9 max-w-[9.375rem] truncate rounded-[0.5rem] border border-line bg-surface px-2 py-0.5 text-[0.8125rem] font-semibold text-ink-2 shadow-float group-data-[near=true]:text-ink group-data-[label=hide]:hidden">
        {label}
      </span>
    </div>
  );
}

export function EndpointContent({ which, label }: { which: "a" | "b"; label: string }) {
  return (
    <span
      title={label}
      className={
        which === "a"
          ? "flex h-9 w-9 items-center justify-center rounded-[0.6875rem] border-2 border-surface bg-sign text-base font-extrabold text-sign-ink shadow-float"
          : "flex h-9 w-9 items-center justify-center rounded-[0.6875rem] border-2 border-accent-ink bg-accent text-base font-extrabold text-accent-ink shadow-float"
      }
    >
      {which === "a" ? "A" : "B"}
    </span>
  );
}
