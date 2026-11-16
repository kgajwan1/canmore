# FinGage sales forecast

**Inventory → Sales forecast** estimates units for seven UTC calendar days, starting today. It divides the units in recorded `sell` movements over the preceding 28 complete UTC days by four. The card shows that period, sale count, unit total, and forecast period; **How this is calculated** shows the model version and accuracy limitations. It updates at UTC midnight and does not include today's partial sales. This is not a revenue or cash-flow estimate: invoices do not currently record sale or payment dates.

The estimate assumes recorded inventory movements capture all sales and the recent rate continues. Stockouts, returns, seasonality, and sales outside FinGage are not modeled. It is unavailable until a saved inventory movement predates the 28-day window and at least one sale is recorded within it. PostgreSQL loads at most the latest 200 movements; if those do not reach the window, the forecast is unavailable rather than treating omitted movements as zero. These checks do not prove that all sales were recorded. A failed or pending business-data load also prevents a forecast. The calculation is local to the active business; no business data is sent to OpenML.

Choose **Try demo data** on the card to see the same calculation using a synthetic 28-day series, even when business history is unavailable. The card labels the result and evidence as simulated; it does not change, save, or import any business records. Choose **Use business data** to return to the actual forecast. Demo mode is temporary and resets when the Inventory screen is reopened or the active business changes.

This is a first Task 8 calculation, not the complete predictive analytics foundation: forecasts are recomputed from saved records, not persisted as insight history, and no recommendation or approval workflow is provided.

## OpenML benchmark

[OpenML 43383, Superstore-Sales-Dataset version 1](https://www.openml.org/search?type=data&sort=runs&id=43383&status=active) is labeled GPL 2 by OpenML. The dataset is not included in the app, imported into business records, or used to train business-specific parameters. The optional benchmark reads a separately downloaded copy and verifies its SHA-256 before use; review the source license before redistributing it.

For a reproducible benchmark, download [the original ARFF file](https://openml.org/data/v1/download/22102208/Superstore-Sales-Dataset.arff) to a local path, then run from `apps/x/apps/renderer`:

```sh
FINGAGE_OPENML_FILE=/path/to/Superstore-Sales-Dataset.arff npm test -- src/fingage/salesForecast.openml.test.ts --reporter=verbose --disableConsoleIntercept
```

The benchmark aggregates the dataset's order-date **sales amounts** into UTC calendar days, treating days without listed orders as zero. Starting after 28 days of history, it tests non-overlapping seven-day windows against the next seven observed days, with no future data in each input. Weighted absolute percentage error (WAPE) is the sum of absolute weekly errors divided by the sum of actual weekly sales. On the checksum-verified 9,800 rows dated 2015-01-03 through 2018-12-30, 204 windows gave 42.49% WAPE for the 28-day model versus 45.95% for a previous-seven-days baseline. This historical dollar-denominated benchmark does not establish accuracy for a different business, units sold, or future periods.
