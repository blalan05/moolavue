import { Title } from "@solidjs/meta";
import { Errored, Loading, Show, createMemo, type ParentProps } from "solid-js";
import { env } from "virtual:solid-env/client";

import { canViewReports } from "./domain/labels";
import { getViewer, signOut } from "./lib/session";
import { paths, Router } from "./router";
import "./App.css";

export default function App() {
  return (
    <Router>
      {(props) => (
        <>
          <Title>{env.VITE_APP_NAME}</Title>
          <Errored
            fallback={(error) => (
              <main class="wrap">
                <h1>Something went wrong</h1>
                <p>{error instanceof Error ? error.message : "Reload and try again."}</p>
              </main>
            )}
          >
            <Loading fallback={<main class="wrap">Loading…</main>}>
              <Shell>{props.children}</Shell>
            </Loading>
          </Errored>
        </>
      )}
    </Router>
  );
}

function Shell(props: ParentProps) {
  const viewer = createMemo(() => getViewer());
  return (
    <>
      <header class="topbar">
        <a class="brand" href={paths()}>
          MoolaVue Bank
        </a>
        <nav>
          <Show when={viewer()?.person}>
            <a href="/app">Accounts</a>
            <a href="/app/profile">Profile</a>
          </Show>
          <Show when={viewer()?.staff}>
            <a href="/staff">Staff desk</a>
          </Show>
          <Show when={canViewReports(viewer()?.staff?.role)}>
            <a href="/staff/reports">Reports</a>
          </Show>
          <Show when={viewer()} fallback={<a href="/sign-in">Sign in</a>}>
            {(current) => (
              <form action={signOut} method="post">
                <span class="who">{current().name}</span>
                <button type="submit">Sign out</button>
              </form>
            )}
          </Show>
        </nav>
      </header>
      {props.children}
    </>
  );
}
