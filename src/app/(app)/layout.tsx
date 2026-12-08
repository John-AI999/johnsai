import { redirect } from "next/navigation";
import { Shell } from "@/components/Shell";
import { currentUserEmail } from "@/lib/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await currentUserEmail())) redirect("/login");
  return <Shell>{children}</Shell>;
}
