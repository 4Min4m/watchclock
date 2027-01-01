import { createFileRoute, Link } from "@tanstack/react-router";
import { canonical, seo } from "@/lib/seo";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";

export const Route = createFileRoute("/terms")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  head: () => ({
    meta: seo({
      title: "Terms of Service",
      description:
        "The rules for using WatchClock, in plain language.",
    }),
    links: canonical("/terms"),
  }),
  component: TermsPage,
});

// Last substantive update to these terms. Bump when the content changes.
const LAST_UPDATED = "January 2027";
const CONTACT_EMAIL = "watchclockapp@gmail.com";

function TermsPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      <article className="mx-auto max-w-2xl px-6 py-16 md:px-8 md:py-24">
        <div className="mb-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">
          Legal
        </div>
        <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">
          Terms of Service
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Last updated: {LAST_UPDATED}
        </p>

        <div className="mt-10 space-y-8 text-sm leading-relaxed text-foreground/85">
          <section>
            <p>
              These terms are the agreement between you and WatchClock ("we", "the app") when you
              use the service. We've kept them short and plain. By creating an account or using
              WatchClock, you agree to them and to our{" "}
              <Link to="/privacy" className="text-primary underline underline-offset-2">Privacy Policy</Link>.
            </p>
          </section>

          <Section title="Who we are">
            <p>
              WatchClock is an independent project, run from the Netherlands. You can reach us at{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline underline-offset-2">
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </Section>

          <Section title="The service">
            <p>
              WatchClock lets you track the TV shows and movies you watch, import a saved TV Time
              export, and share activity with people who follow you. It is free. It is
              still evolving: features may change, and we may pause or end the service — if we end
              it, we'll give reasonable notice so you can download your data first.
            </p>
          </Section>

          <Section title="Your account">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>You must be at least 16 years old to create an account.</li>
              <li>One account per person. Keep your password to yourself; you're responsible for what happens under your account.</li>
              <li>Give an email address you control, so we can reach you about your account.</li>
            </ul>
          </Section>

          <Section title="Your content">
            <p>
              What you add — your library, watch history, ratings, comments, profile — stays yours.
              You give us permission to store it and to show it to other users as the app's
              features intend (for example, your profile and comments are visible to others; the
              Privacy Policy lists who sees what). That permission ends when you delete the content or your account,
              except for copies in our encrypted backups until they age out (see the Privacy Policy).
            </p>
          </Section>

          <Section title="Acceptable use">
            <p>Please don't:</p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5">
              <li>post anything illegal, hateful, harassing, sexually explicit, or that infringes someone else's rights;</li>
              <li>impersonate others, spam, or use the social features to advertise;</li>
              <li>scrape the service, overload it with automated requests, or try to get around its limits or security;</li>
              <li>access other people's accounts or data.</li>
            </ul>
            <p className="mt-3">
              We may remove content that breaks these rules, and suspend or close accounts that
              seriously or repeatedly do. We'll tell you why, unless the law or someone's safety
              prevents it.
            </p>
            <p className="mt-3">
              See something that breaks these rules or the law? Use the Report button on a comment or
              profile, or email us. If we removed something of yours and you disagree, email us too and
              we'll look at it again.
            </p>
          </Section>

          <Section title="Show and movie information">
            <p>
              Titles, artwork, air dates and similar data come from third parties, including The
              Movie Database (TMDB), TVmaze and OMDb. This product uses the TMDB API but is not endorsed
              or certified by TMDB. We do our best to keep this data accurate, but can't guarantee it.
            </p>
          </Section>

          <Section title="Ending your use">
            <p>
              You can stop using WatchClock anytime and delete your account yourself in Settings —
              this removes your data, as described in the Privacy Policy. You can download a copy of
              your data first (Settings → Your data).
            </p>
          </Section>

          <Section title="Liability">
            <p>
              WatchClock is provided free of charge and "as is". To the extent the law allows, we
              aren't liable for indirect damage or for losses caused by outages, data from third
              parties, or other users' content. Nothing in these terms limits rights you have as a
              consumer that cannot be limited by agreement, or our liability for intent or gross
              negligence.
            </p>
          </Section>

          <Section title="Changes to these terms">
            <p>
              If we change these terms in a meaningful way, we'll update the date at the top of this
              page and, for important changes, tell you in the app. If you keep using WatchClock
              after a change, the new terms apply; if you don't agree, you can delete your account.
            </p>
          </Section>

          <Section title="Law and disputes">
            <p>
              These terms are governed by Dutch law. If you live in the EU, you also keep the
              protection of the mandatory consumer laws of your own country, and you can bring a
              dispute before the courts where you live. Please contact us first — most problems are
              easier to solve by email.
            </p>
          </Section>
        </div>

        <div className="mt-14 border-t border-border pt-8 text-sm text-muted-foreground">
          <Link to="/" className="text-primary underline underline-offset-2">
            Back to WatchClock
          </Link>
        </div>
      </article>

      <SiteFooter />
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold tracking-tight text-foreground">{title}</h2>
      {children}
    </section>
  );
}
