@search
Feature: Find bundle pages
  As a bundle reader
  I want to find relevant pages by their content
  So that I can get to the original page quickly

  Scenario: Find a page by title or body text
    Given Bench Notes is open
    When the reader searches for a distinctive term from a page
    Then the matching page appears with its title and location

  Scenario: Explain a keyword match on a Library card
    Given a concept has authored tags and a matching sentence in its article
    When the reader searches for a keyword in that sentence
    Then the card shows the title and authored tags
    And the matching sentence highlights the keyword
    And its category accent matches the category in Full Graph

  Scenario: Find matches across open bundles
    Given multiple bundles contain pages about cold starts
    When the Desktop reader searches all open bundles
    Then matches identify the bundle each page belongs to

  Scenario: Distinguish no matches from an unavailable bundle
    Given Bench Notes is open
    When the reader searches for a term absent from the bundle
    Then the search returns no matches without reporting a bundle failure

  Scenario: Open the exact page from a search result
    Given a search finds pages with the same title
    When the reader opens the match for the chosen location
    Then the returned content belongs to that location

  Scenario: Report that additional command-line matches exist
    Given a query has more matches than requested
    When the operator searches from the CLI
    Then the result identifies the number of matches beyond those returned

  @cli @planned @OKF-I012
  Scenario: Search a very large bundle outside Desktop
    Given Desktop can search a bundle that exceeds the ordinary snapshot limit
    When the operator searches the same bundle from the CLI
    Then the matching pages are returned

  Scenario: Rank body matches independently of folder names
    Given six pages mention a phrase and one guide focuses on it
    When the guide moves between folders
    Then the guide still leads body matches and an exact title still comes first
