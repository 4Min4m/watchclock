import { createFileRoute, Link } from "@tanstack/react-router";
import { canonical, seo } from "@/lib/seo";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { TURNSTILE_SITE_KEY } from "@/components/auth/Turnstile";
import { SiteFooter } from "@/components/marketing/SiteFooter";

export const Route = createFileRoute("/privacy")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  head: () => ({
    meta: seo({
      title: "Privacy Policy",
      description:
        "How WatchClock collects, uses, and protects your data, and how to exercise your rights.",
    }),
    links: canonical("/privacy"),
  }),
  component: PrivacyPage,
});

// Last substantive update to this policy. Bump when the content changes.
const LAST_UPDATED = "January 2027";
const CONTACT_EMAIL = "watchclockapp@gmail.com";

function PrivacyPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      <article className="mx-auto max-w-2xl px-6 py-16 md:px-8 md:py-24">
        <div className="mb-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">
          Legal
        </div>
        <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">
          Privacy Policy
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Last updated: {LAST_UPDATED}
        </p>

        <div className="mt-10 space-y-8 text-sm leading-relaxed text-foreground/85">
          <section>
            <p>
              WatchClock ("we", "the app") is a TV and movie tracking service. This
              policy explains, in plain terms, what data we hold, why, who we share it
              with, and the rights you have over it. We've tried to keep it honest and
              free of boilerplate — it describes what the app actually does, nothing more.
            </p>
          </section>

          <Section title="Who is responsible for your data">
            <p>
              WatchClock is an independent project, run from the Netherlands. For any privacy question, or to
              exercise any of the rights described below, contact us at{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline underline-offset-2">
                {CONTACT_EMAIL}
              </a>{" "}
              and we'll respond within a month.
            </p>
          </Section>

          <Section title="What we collect">
            <p>We only hold data needed to run the service:</p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5">
              <li>
                <strong className="text-foreground">Account details.</strong> Your email
                address, and — if you sign in with Google — your name and profile picture
                as provided by Google. That's the extent of what Google shares with us.
              </li>
              <li>
                <strong className="text-foreground">Your tracking data.</strong> The shows
                and movies you track, episodes you mark watched, watchlist, ratings,
                comments, reactions, and who you follow. This is the content you create by
                using the app.
              </li>
              <li>
                <strong className="text-foreground">Safety data.</strong> Who you block, reports
                you send or that are made about your content, and suspensions, so we can keep the
                social features usable.
              </li>
              <li>
                <strong className="text-foreground">Messages to us.</strong> When you use "Report a
                problem", we store what you write, the page you were on and your browser version.
                Only the people who run WatchClock can read it.
              </li>
              <li>
                <strong className="text-foreground">Imported data.</strong> If you import a
                TV Time export, we process that
                file to rebuild your library. The file itself is not retained after import.
              </li>
              <li>
                <strong className="text-foreground">Technical data.</strong> When something
                goes wrong, our error-tracking tool records your account ID and technical
                details (browser, page address, IP address) to help us fix bugs. It also keeps a
                short replay of the screen around the error, with all text masked and all images
                blocked before it leaves your browser. We also measure page speed for a sample
                of visits. A page address can contain the name of a show or a username.
              </li>
              <li>
                <strong className="text-foreground">Usage analytics — only if you allow it.</strong>{" "}
                Off unless you choose "Allow" (the banner, or Settings → Privacy). If you do, we record
                pages you open and a few product events (signing up, importing, marking something
                as watched, adding or rating a title, following someone, deleting your account),
                linked to your account ID when you're signed in. No session recordings, no
                tracking of every click.
              </li>
            </ul>
            <p className="mt-3">
              We do not run advertising, we do not sell your data, and we do not track you
              across other websites.
            </p>
          </Section>

          <Section title="What other people can see">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong className="text-foreground">Anyone, even without an account:</strong> your
                profile (username, name, picture, bio), your totals, your favorites, and who you
                follow and who follows you. Comments, reactions and character votes on episodes are
                also public.
              </li>
              <li>
                <strong className="text-foreground">People who follow you:</strong> your recent
                activity, such as episodes and movies you watched, ratings you gave and shows you
                finished.
              </li>
              <li>
                <strong className="text-foreground">Other members:</strong> when we suggest you to
                someone with similar taste, they see how many shows you have in common and the name
                of one of them.
              </li>
              <li>
                <strong className="text-foreground">Only you:</strong> your email address, your full
                watch history, your library and your list of ratings.
              </li>
            </ul>
          </Section>

          <Section title="Why we use it, and our legal basis">
            <p>
              We process your account and tracking data to provide the service you signed
              up for — that is our contractual basis under the GDPR. We process limited
              technical and error data to keep the app working, and safety data to deal with
              abuse; both are our legitimate interest. Usage analytics run only with your consent, which you can
              withdraw anytime in Settings → Privacy. We do not use your data for any purpose
              beyond running and improving WatchClock.
            </p>
          </Section>

          <Section title="Who we share it with">
            <p>
              We don't sell or rent your data. We rely on a small set of service providers
              who process data strictly on our behalf to make the app function:
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5">
              <li>
                <strong className="text-foreground">Supabase</strong> — hosts our database and
                handles sign-in.
              </li>
              <li>
                <strong className="text-foreground">Our email delivery provider</strong> — receives
                your email address to deliver account emails (confirmation, password reset).
              </li>
              <li>
                <strong className="text-foreground">Vercel</strong> — hosts and serves the
                application.
              </li>
              <li>
                <strong className="text-foreground">Google</strong> — provides sign-in, if
                you choose that option. Your browser also loads our fonts, the Google button on the
                sign-in page and Google profile pictures from Google, which therefore sees your IP
                address.
              </li>
              {TURNSTILE_SITE_KEY && (
                <li>
                  <strong className="text-foreground">Cloudflare</strong> — checks on the sign-in
                  page that you're not a bot, using technical data such as your IP address.
                </li>
              )}
              <li>
                <strong className="text-foreground">Sentry</strong> — records errors so we
                can fix them (the technical data described above).
              </li>
              <li>
                <strong className="text-foreground">TMDB</strong> — supplies show and movie
                metadata. Our servers look up the data, but your browser loads posters and other
                images straight from TMDB, which therefore sees your IP address. We never send
                them your account details.
              </li>
              <li>
                <strong className="text-foreground">GitHub</strong> — stores encrypted
                database backups. Backups are encrypted before they leave our systems.
              </li>
              <li>
                <strong className="text-foreground">PostHog</strong> — usage analytics, only if
                you allow them (see above).
              </li>
              <li>
                <strong className="text-foreground">TVmaze and OMDb</strong> — supply exact episode
                air times, and awards and ratings. Only our servers contact them; they never receive
                your data.
              </li>
            </ul>
          </Section>

          <Section title="Cookies and local storage">
            <p>
              We don't use advertising or cross-site cookies. Your browser stores: your sign-in
              session (so you stay signed in — strictly necessary), your analytics choice, and small
              display preferences such as TV or movie mode and tips you closed. Our error-tracking
              tool keeps a temporary identifier until you close the tab. PostHog stores an identifier in your browser only after you choose "Allow".
            </p>
          </Section>

          <Section title="Where your data is processed">
            <p>
              Our database is hosted in the EU (Frankfurt). Some providers above — such as Vercel,
              Sentry, PostHog and GitHub — may process data in the United States. For those
              transfers we rely on the safeguards the providers offer under the GDPR, such as the
              EU–US Data Privacy Framework or the European Commission's standard contractual clauses.
            </p>
          </Section>

          <Section title="Your rights">
            <p>
              Under the GDPR you can access, correct, or delete your data, and object to or
              restrict how we process it, and take it with you. In practice:
            </p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5">
              <li>
                <strong className="text-foreground">Delete everything, yourself, anytime.</strong>{" "}
                Settings → Delete account permanently removes your profile, watch history,
                watchlist, ratings, comments, and follows. This is immediate and
                irreversible — no need to ask us.
              </li>
              <li>
                <strong className="text-foreground">Edit your details</strong> from the
                Settings page at any time.
              </li>
              <li>
                <strong className="text-foreground">Download a copy</strong> of everything we hold
                about you: Settings → Your data → Download my data (a JSON file).
              </li>
              <li>
                <strong className="text-foreground">Withdraw analytics consent</strong> anytime:
                Settings → Privacy.
              </li>
              <li>
                For any other request, email us at{" "}
                <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline underline-offset-2">
                  {CONTACT_EMAIL}
                </a>
                .
              </li>
            </ul>
            <p className="mt-3">
              If you believe we've mishandled your data, you have the right to complain to
              your local data protection authority. In the Netherlands that is the Autoriteit
              Persoonsgegevens.
            </p>
          </Section>

          <Section title="How long we keep it">
            <p>
              We keep your data for as long as your account exists. When you delete your
              account, your data is removed from our live systems immediately. Encrypted
              backups are kept for 30 days and then deleted automatically, so any residual
              copy disappears within a month. Reports of rows an import couldn't match are
              kept with your account, and are deleted with it. Error reports and analytics
              events expire on their own schedule at Sentry and PostHog; email us if you want
              yours removed sooner.
            </p>
          </Section>

          <Section title="Children">
            <p>
              WatchClock is not intended for children under 16, and we don't knowingly
              collect their data.
            </p>
          </Section>

          <Section title="Changes to this policy">
            <p>
              If we make meaningful changes, we'll update the date at the top of this page and, for
              important ones, tell you in the app. If a change needs your consent, we'll ask.
              See also our{" "}
              <Link to="/terms" className="text-primary underline underline-offset-2">Terms of Service</Link>.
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
      <h2 className="mb-3 text-lg font-semibold tracking-tight text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}
