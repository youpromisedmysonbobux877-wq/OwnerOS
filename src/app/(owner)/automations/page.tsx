"use client";
import * as React from "react";
import { RequireRole } from "@/components/providers/guards";
import { AutomationsPanel } from "@/components/automations/automations-panel";

export default function AutomationsPage() {
  return <RequireRole roles={["owner"]}><AutomationsPanel /></RequireRole>;
}
