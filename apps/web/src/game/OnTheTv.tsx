/** Between things to do, while a TV runs the show: where to look. */
export function OnTheTv({ children }: { children: React.ReactNode }) {
  return (
    <section className="card">
      <p className="center on-the-tv">{children}</p>
    </section>
  );
}
