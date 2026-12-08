/**
 * JsonLd — injects JSON-LD structured data into the page.
 *
 * Usage:
 *   <JsonLd data={{ "@context": "https://schema.org", "@type": "Course", ... }} />
 *   <JsonLd data={[orgSchema, websiteSchema]} />
 *
 * Multiple objects are rendered as SEPARATE <script type="application/ld+json">
 * tags — concatenating them into a single tag produces invalid JSON-LD
 * (parsers must see exactly one top-level JSON value per script). Safe for
 * server components.
 */
export default function JsonLd({ data }: { data: object | object[] | null | undefined }) {
  const items = (Array.isArray(data) ? data : [data]).filter(
    (d): d is object => !!d && typeof d === "object"
  );
  if (items.length === 0) return null;
  return (
    <>
      {items.map((item, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(item) }}
        />
      ))}
    </>
  );
}
