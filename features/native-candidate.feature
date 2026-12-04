Feature: Native OKFarium portable candidate

  Scenario: Compare a captured snapshot across native entry points
    Given I have the demo bundle and the native Windows package
    When I validate it in the CLI and read a graph resource through stdio MCP
    Then both outputs carry the same snapshot digest
    And Desktop builds Full Graph for that digest without importing JSON

  Scenario: Run the package without Node
    Given WebView2 is available and Node is not on PATH
    When I launch the packaged Desktop and open the demo
    Then the reader follows a local reference
    And Desktop opens Full Graph
    And the packaged console executable can also act as the stdio MCP server

  Scenario: Keep old and new diagnostics comparable
    Given a frozen snapshot has an unsupported OKF version
    When I ask the native and baseline CLIs for its graph
    Then both return best-effort output without claiming conformance
