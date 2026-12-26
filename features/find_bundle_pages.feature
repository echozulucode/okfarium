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

  @desktop @local_trial @OKF-I032
  Scenario: Group browsing without hiding relevance-ranked search hits
    Given the library contains pages in several bundles and authored categories
    When the reader browses all bundles with an empty query
    Then each bundle header opens its hierarchy of folder headings
    And cards are indented according to the level of their containing folder
    When the reader selects one bundle
    Then its root cards remain visible without a redundant bundle header
    And nested authored folder headings show only the title and disclosure control
    When the reader collapses an ancestor heading
    Then all its descendant headings and cards are hidden
    And expanding it restores the loaded descendant cards
    When the reader searches for a phrase in the default grouped mode
    Then the matching cards remain under their containing folder headers
    When the reader selects automatic grouping using the toolbar icon
    Then the matching cards are shown in flat relevance order
    When the reader selects the flat grouping icon
    Then both browsing and search results are flat
    And the chosen mode remains selected on the next launch

  @desktop @local_trial @OKF-I033
  Scenario: Scroll beyond the original first 100 matches
    Given a bundle contains more than 100 matching pages
    When the reader scrolls to the next page of results
    Then the remaining matching pages become available without duplicates
    And only the nearby rows of cards are mounted
    When the reader opens a concept and returns to the library
    Then the selected result position and keyboard focus are restored

  @desktop @local_trial @OKF-I033
  Scenario: Discard an obsolete continuation when its query changes
    Given the reader has requested another page from a previous search
    When the reader changes the search text before that page returns
    Then only cards from the current query appear
    And a stale search continuation cannot insert previous results
