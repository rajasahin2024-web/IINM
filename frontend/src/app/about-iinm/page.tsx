import { serverFetch, isDbDown } from "@/lib/serverFetch";
import AboutIinmClient, { AboutInitialData } from "./AboutIinmClient";

/**
 * /about-iinm — server-rendered institutional about page.
 * About settings, extended content (founders/gallery/timeline), leadership
 * team, and core values are fetched on the server so the story, mission,
 * founder bios, and team names are crawler-visible in the initial HTML.
 */
export default async function AboutIinmPage() {
  const [settingsData, extendedData, teamData, valuesData] = await Promise.all([
    serverFetch("/about/settings", 300),
    serverFetch("/about/extended", 300),
    serverFetch("/leadership/public", 300),
    serverFetch("/about/core-values", 300),
  ]);

  const initialData: AboutInitialData = {
    settings: settingsData && !isDbDown(settingsData) && !Array.isArray(settingsData)
      ? (settingsData as AboutInitialData["settings"])
      : null,
    extended: extendedData && !isDbDown(extendedData) && !Array.isArray(extendedData)
      ? (extendedData as AboutInitialData["extended"])
      : null,
    team: Array.isArray(teamData) ? teamData : null,
    values: Array.isArray(valuesData) ? valuesData : null,
  };

  return <AboutIinmClient initialData={initialData} />;
}
