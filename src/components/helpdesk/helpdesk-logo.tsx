import Image from "next/image";
import { cn } from "@/lib/utils";

// Task 666 — WebriQ Helpdesk logo: the same WebriQ logo as the Hub sign-in (auth-split-shell), with a "Helpdesk" wordmark.
// Shared by the sign-in pages and the signed-in header. Decorative image: the wordmark carries the name.
export function HelpdeskLogo({ size = "md", className }: { size?: "md" | "lg"; className?: string }) {
  const lg = size === "lg";
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-semibold tracking-tight text-helpdesk-ink", className)}>
      <Image src="/webriq_logo.webp" alt="" width={40} height={40} priority className={cn("object-contain", lg ? "h-10 w-10" : "h-8 w-8")} />
      <span className={cn("font-heading", lg ? "text-lg" : "text-base")}>
        WebriQ <span className="text-auth-blue-700">Helpdesk</span>
      </span>
    </span>
  );
}
