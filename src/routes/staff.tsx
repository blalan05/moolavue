import type { RouteDefinition } from "@solidjs/router";
import type { ParentProps } from "solid-js";

import { enterStaff } from "../lib/session";

export const route = {
  preload: () => enterStaff(),
} satisfies RouteDefinition;

export default function StaffLayout(props: ParentProps) {
  return <>{props.children}</>;
}
