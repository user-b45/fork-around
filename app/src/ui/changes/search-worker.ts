import { ISearchInput, ISearchOptions, searchFile } from './search-matches'

self.onmessage = ({
  data,
}: MessageEvent<{ inputs: ISearchInput[]; options: ISearchOptions }>) => {
  self.postMessage(data.inputs.map(input => searchFile(input, data.options)))
}
