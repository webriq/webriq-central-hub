import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { V2_ROUTES } from "@/config/constants";

export function PageHeader({ title, subtitle, back = true }: { title: string; subtitle?: string; back?: boolean }) {
  return (
    <div>
      {back && (
        <Link href={V2_ROUTES.PERFORMANCE} className="mb-1 inline-flex min-h-11 items-center gap-1 text-[12px] font-semibold text-[#0063D6] hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF] md:min-h-0">
          <ChevronLeft size={14} aria-hidden="true" />Team performance
        </Link>
      )}
      <h1 className="font-heading text-[22px] font-semibold text-slate-900">{title}</h1>
      {subtitle && <p className="text-[13px] text-slate-500">{subtitle}</p>}
    </div>
  );
}
