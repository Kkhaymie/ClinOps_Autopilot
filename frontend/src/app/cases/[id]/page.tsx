"use client";
import { use } from "react";
import { CaseView } from "@/components/case-view";
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <CaseView id={id} />;
}
