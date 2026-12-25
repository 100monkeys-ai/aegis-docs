import Link from 'next/link';
import type { Metadata } from 'next';
import { siteDescription, siteName } from '@/lib/site';

// The landing page's title is its own heading; its description is the docs
// home's.
export const metadata: Metadata = {
  title: 'The orchestrator for autonomous AI agents',
  description: siteDescription,
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'The orchestrator for autonomous AI agents',
    description: siteDescription,
    url: '/',
    type: 'website',
    siteName,
  },
};

const features = [
  {
    title: '100monkeys Execution Loop',
    description:
      'Agents run in a supervised generate → validate → refine cycle. Each agent sets how many tries it gets (5 by default), with gradient-scored validation (0.0–1.0), not binary pass/fail.',
  },
  {
    title: 'Docker & Podman Containers',
    description:
      'Every agent runs in a container, on Docker or on Podman, rootless Podman included.',
  },
  {
    title: 'Secure Tool Access (SEAL)',
    description:
      "An agent's tool calls go through the orchestrator, which checks each one against the run's security context. A call sent over SEAL carries an Ed25519-signed envelope. Tool credentials stay out of the agent's container.",
  },
  {
    title: 'Declarative Agent Manifests',
    description:
      'Define agents as Kubernetes-style YAML: apiVersion, kind, metadata, spec. Set model, runtime, security policy, resource limits, and tool capabilities in one file.',
  },
  {
    title: 'Workflow FSMs',
    description:
      'Compose agents into durable finite state machines with a shared Blackboard context. States can be agent executions, container steps, or human approval gates.',
  },
  {
    title: 'Parallel Agents',
    description:
      'A workflow state can run several agents side by side and combine their results. An agent can also start another agent while it runs.',
  },
];

export default function HomePage() {
  return (
    <div className="flex flex-col items-center w-full">
      {/* Hero */}
      <section className="flex flex-col items-center text-center px-4 pt-20 pb-16 max-w-3xl">
        <div className="mb-4 inline-flex items-center rounded-full border border-fd-border bg-fd-muted px-3 py-1 text-xs font-medium text-fd-muted-foreground">
          Open Source · AGPL 3.0
        </div>
        <h1 className="text-5xl font-bold tracking-tight mb-5">
          The orchestrator for autonomous AI agents
        </h1>
        <p className="text-xl text-fd-muted-foreground leading-relaxed mb-8">
          AEGIS manages the full lifecycle of AI agents — from manifest deployment through iterative
          execution, secure tool access and workflow coordination. Agents run in isolated containers,
          and the orchestrator checks every tool call they make.
        </p>
        <div className="flex flex-wrap gap-3 justify-center">
          <Link
            href="/docs/getting-started"
            className="bg-fd-primary text-fd-primary-foreground px-6 py-3 rounded-md font-medium hover:bg-fd-primary/90 transition-colors"
          >
            Get Started
          </Link>
          <Link
            href="/docs"
            className="border border-fd-border px-6 py-3 rounded-md font-medium hover:bg-fd-muted transition-colors"
          >
            Read the Docs
          </Link>
        </div>
      </section>

      {/* Quick Start */}
      <section className="w-full max-w-3xl px-4 pb-16">
        <h2 className="text-2xl font-bold mb-6 text-center">Quick Start</h2>
        <div className="rounded-lg border border-fd-border bg-fd-muted/40 overflow-hidden text-sm">
          <div className="flex items-center gap-2 border-b border-fd-border px-4 py-2 text-xs font-medium text-fd-muted-foreground">
            <span>bash</span>
          </div>
          <pre className="p-4 whitespace-pre-wrap break-words leading-relaxed text-fd-foreground/90">
            <code>{`# 1. Install AEGIS
curl -fsSL https://get.100monkeys.ai | bash

# 2. Initialize local stack and config
aegis init

# 3. Execute hello-world (if deployed during init)
aegis task execute hello-world \\
  --input '{"task": "Write a Python Fibonacci function."}' \\
  --follow

# Output:
# Executing agent 88b73d1b-0da0-4b92-9376-fd744b9cafbf...
# ✓ Execution started: f668f593-370f-4c19-b043-0487e9bd1ae5
# [2026-02-25T13:56:43.164238272+00:00] Iteration 1`}</code>
          </pre>
        </div>
        <p className="text-center text-sm text-fd-muted-foreground mt-4">
          Need more detail?{' '}
          <Link href="/docs/getting-started" className="underline underline-offset-4 hover:text-fd-foreground">
            Full Getting Started guide →
          </Link>
        </p>
      </section>

      {/* Features */}
      <section className="w-full max-w-5xl px-4 pb-20">
        <h2 className="text-2xl font-bold mb-8 text-center">What AEGIS provides</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {features.map((f) => (
            <div
              key={f.title}
              className="rounded-lg border border-fd-border bg-fd-card p-5 flex flex-col gap-2"
            >
              <h3 className="font-semibold text-sm">{f.title}</h3>
              <p className="text-sm text-fd-muted-foreground leading-relaxed">{f.description}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
