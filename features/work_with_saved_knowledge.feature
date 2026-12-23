@index
Feature: Work with saved knowledge
  As a bundle reader
  I want to know whether an answer comes from the files or from a saved copy
  So that I can decide when to refresh

  Scenario: Say that a saved answer was not checked against the files
    Given Bench Notes has a saved index
    When the operator searches Bench Notes
    Then the answer identifies the saved copy it came from
    And the answer does not claim that the files were checked

  Scenario: See the state of the index without building it
    Given Bench Notes has never been indexed
    When the operator asks for the index status
    Then the status says that no index exists
    And no index is created

  Scenario: Find edited text after a refresh
    Given a page in Bench Notes was edited after indexing
    When the operator refreshes the index
    Then a search finds the edited text

  Scenario: Repeat an earlier question on the same content
    Given the operator kept the identity of an earlier saved copy
    And Bench Notes was refreshed once since then
    When the operator asks for the page from the earlier copy
    Then the earlier text is returned

  Scenario: Report a saved copy that is no longer kept
    Given the operator kept the identity of a copy that is no longer kept
    When the operator asks for a page from that copy
    Then the answer says that the copy is unavailable
    And no other copy is used in its place

  Scenario: Do not answer for a folder that is gone
    Given Bench Notes has a saved index
    And its folder was moved away
    When the operator searches Bench Notes
    Then the answer reports that the folder is unavailable

  Scenario: Work without leaving a copy on the disk
    Given the operator turned the shared index off
    When the operator searches Bench Notes
    Then matching pages are returned
    And no copy of the pages is saved

  Scenario: Keep the index away from the bundle
    Given the operator chose an index folder inside Bench Notes
    When the operator searches Bench Notes
    Then the search is refused
    And nothing is written to Bench Notes
