import type { AudienceList } from "@doodallery/shared";

/* Audience emails. Pure builders; the unsubscribe placeholder is replaced
   per recipient when a notice or newsletter fans out in SQL. */

export const UNSUBSCRIBE = "{{unsubscribe}}";
const line = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export function confirmMessage(input: {
  list: AudienceList;
  artist: string;
  series?: string;
  link: string;
  platform: string;
  en: boolean;
}) {
  const artist = line(input.artist);
  const what =
    input.list === "club"
      ? input.en
        ? `${artist}'s Mail Club`
        : `o Mail Club de ${artist}`
      : input.en
        ? `new chapters of “${line(input.series ?? "")}” by ${artist}`
        : `novos capítulos de “${line(input.series ?? "")}”, de ${artist}`;
  return {
    subject: line(input.en ? `Confirm: ${what}` : `Confirme: ${what}`),
    text: [
      input.en
        ? `Someone (hopefully you) asked to receive ${what} at this address.`
        : `Alguém (esperamos que você) pediu para receber ${what} neste endereço.`,
      "",
      input.en
        ? "Open the link to confirm. If it wasn't you, ignore this message and nothing will be sent."
        : "Abra o link para confirmar. Se não foi você, ignore esta mensagem e nada será enviado.",
      "",
      input.en ? `Sent by ${input.platform} on behalf of ${artist}.` : `Enviado por ${input.platform} em nome de ${artist}.`,
    ].join("\n"),
    link: input.link,
  };
}

export function chapterMessage(input: { artist: string; series: string; chapter: string; url: string; en: boolean }) {
  const artist = line(input.artist);
  const series = line(input.series);
  const chapter = line(input.chapter);
  return {
    subject: line(input.en ? `New chapter: ${series} · ${chapter}` : `Novo capítulo: ${series} · ${chapter}`),
    text: [
      input.en
        ? `${artist} published “${chapter}” in ${series}.`
        : `${artist} publicou “${chapter}” em ${series}.`,
      "",
      input.url,
      "",
      "—",
      input.en
        ? `You follow ${series}. Stop following this series (other preferences are kept): ${UNSUBSCRIBE}`
        : `Você segue ${series}. Deixar de seguir esta série (as outras preferências continuam): ${UNSUBSCRIBE}`,
    ].join("\n"),
  };
}
