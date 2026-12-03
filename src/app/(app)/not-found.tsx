import Link from "next/link";

/*
 * notFound() inside the signed-in app (a deleted book, someone else's book)
 * lands here, inside the app shell, instead of on the public 404 page.
 */
export default function AppNotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-24 text-center">
      <h1 className="font-display text-2xl font-extrabold">
        We couldn&apos;t find that book
      </h1>
      <p className="mt-3 text-muted-foreground">
        It may have been deleted, or the link belongs to another account.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href="/books"
          className="inline-flex items-center rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background transition-colors hover:bg-foreground/85"
        >
          My eBooks
        </Link>
        <Link
          href="/dashboard"
          className="inline-flex items-center rounded-full border border-border px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-muted"
        >
          Dashboard
        </Link>
      </div>
    </div>
  );
}
