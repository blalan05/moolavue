import type { RouteDefinition } from "@solidjs/router";
import { type ParentProps } from "solid-js";

import { enterApp } from "../lib/session";

export const route = {
  preload: () => enterApp(),
} satisfies RouteDefinition;

export default function MemberLayout(props: ParentProps) {
  return <>{props.children}</>;
}
