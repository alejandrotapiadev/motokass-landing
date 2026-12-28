export function Stars({ rating, count }: { rating: number; count?: number }) {
  const rounded = Math.round(rating * 2) / 2;
  return (
    <span className="stars" role="img" aria-label={`Valoración ${rating.toLocaleString("es-ES")} de 5${count ? `, ${count} ${count === 1 ? "opinión" : "opiniones"}` : ""}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={i <= rounded ? "on" : i - 0.5 === rounded ? "half" : ""} aria-hidden="true">★</span>
      ))}
    </span>
  );
}
