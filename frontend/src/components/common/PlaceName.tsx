type PlaceNameProps = { name: string; nameEn?: string | null };

/** A place name in its own script, followed by the English name when there is one. */
export function PlaceName({ name, nameEn }: PlaceNameProps) {
  return (
    <span>
      <span dir="auto">{name}</span>
      {nameEn && nameEn !== name && (
        <>
          {" "}
          (<span dir="ltr">{nameEn}</span>)
        </>
      )}
    </span>
  );
}
