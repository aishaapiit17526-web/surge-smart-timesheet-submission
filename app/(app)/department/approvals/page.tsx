import { redirect } from "next/navigation";

// The old Department > Approvals placeholder. Approvals now live in one
// inbox for every reviewer (PMs, Department Heads, senior reviewers, HR).
export const instant = false;

export default function DepartmentApprovalsPage() {
  redirect("/approvals");
}
