export type WeatherError =
	/** The request failed: no connection, a timeout, or an HTTP error status.
	 *  `detail` is for logs only; `status` is the HTTP status when there was one. */
	| { type: "WeatherProviderFailed"; detail: string; status?: number }
	/** The answer is not the shape the adapter reads. `detail` is for logs only. */
	| { type: "WeatherMalformed"; detail: string };

/** What a weather error says in a log line. Never shown to a client. */
export function weatherErrorDetail(error: WeatherError): string {
	return error.detail;
}
