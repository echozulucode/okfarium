Feature: Browse the same local OKF snapshot across surfaces

  Scenario: Build a graph from a selected folder
    Given I have opened the fictional Bench Notes bundle
    When I select Full Graph in Desktop
    Then the graph shows two concepts without a JSON import
    And its snapshot digest matches the CLI and MCP projections

  Scenario: Read a concept and follow a reference
    Given I am reading Cold Start in Desktop
    When I follow the Line Check reference
    Then the reader lands at First reading
    And Previous article returns to Cold Start

  Scenario: Report a missing target without claiming a format error
    Given a syntactically valid bundle contains a missing relative reference
    When I validate the bundle
    Then the review reports an unresolved-link advisory

  Scenario: Inspect a graph via local MCP
    Given a client started the MCP process with an explicit bundle root
    When the client requests a graph and reads its resource link
    Then it receives a graph bound to that bundle snapshot
    And it cannot read a file outside the captured Markdown
