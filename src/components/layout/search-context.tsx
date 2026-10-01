import { createContext, useContext } from "react";

/**
 * Lets anything inside the app shell open the global search dialog — the
 * desktop header trigger, the mobile centre tab, and the Browse page's search
 * field — without prop-drilling. The dialog itself is mounted once, in the
 * _app layout.
 */
/** Optional `initialTerm` pre-fills the dialog (e.g. the Browse filter hands
 *  its query over when the local catalog has no match). */
export type OpenSearch = (initialTerm?: string) => void;

const OpenSearchContext = createContext<OpenSearch>(() => {});

export const OpenSearchProvider = OpenSearchContext.Provider;

export function useOpenSearch(): OpenSearch {
  return useContext(OpenSearchContext);
}
