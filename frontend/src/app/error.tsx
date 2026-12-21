"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div className="center-page">
      <section className="panel password-panel">
        <h1>We couldn’t open this page</h1>
        <p>
          Please try again. Your saved reports remain with your organisation.
        </p>
        <button className="btn btn-primary" onClick={reset}>
          Try again
        </button>
      </section>
    </div>
  );
}
