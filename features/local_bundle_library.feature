@desktop
Feature: Local bundle library
  As a Desktop reader
  I want to browse selected bundles without publishing them
  So that I can work with private knowledge offline

  Scenario: Start with an empty library
    Given no bundle is selected
    When the reader opens Desktop
    Then the library explains how to add a local bundle

  Scenario: Add a local bundle
    Given Bench Notes is available on disk
    When the reader adds Bench Notes
    Then its pages are available to browse

  Scenario: Reject a folder without eligible Markdown
    Given a folder has no eligible Markdown pages
    When the reader tries to add it
    Then Desktop explains why the folder cannot be opened as a bundle

  Scenario: Refresh an open bundle explicitly
    Given a page in an open bundle was edited after capture
    When the reader chooses Refresh selected bundle
    Then the refreshed page shows the new content

  Scenario: Restore a manually added bundle
    Given the reader used Add bundle to open Bench Notes
    When the reader restarts Desktop without any startup folders
    Then Bench Notes is restored in the library

  Scenario: Keep the saved list across an application upgrade
    Given Desktop remembers Bench Notes for this user
    When the reader installs a newer Desktop version over the current one
    Then Bench Notes is restored without adding the folder again

  Scenario: Keep a disconnected bundle in the saved list
    Given the reader added a bundle and later disconnected its drive
    When Desktop starts while the folder is unavailable
    Then it marks the saved folder unavailable
    And it offers to forget the folder without changing its files
    When the reader reconnects the drive and restarts Desktop
    Then the saved bundle is restored

  Scenario: Forget a bundle without changing its files
    Given the reader added Bench Notes
    When the reader forgets Bench Notes and restarts Desktop
    Then Bench Notes is not opened automatically
    And its original files are unchanged

  Scenario: Open a folder only for this session
    Given the reader opens a bundle using a command-line startup argument
    When they restart Desktop without that argument
    Then that bundle is not opened automatically

  Scenario: Focus the library on a selected bundle
    Given the library contains Bench Notes and Workshop Notes
    When the reader selects Bench Notes
    Then the library shows only pages from Bench Notes

  Scenario: Find a title while typing a word
    Given the open bundle contains a page titled Animation
    When the reader types anim in library search
    Then Animation appears in the results
    When the reader completes the word animation
    Then Animation remains in the results

  Scenario: Remove the right-clicked bundle with a native menu
    Given Bench Notes is selected and Workshop Notes is also open
    When the reader right-clicks Workshop Notes and chooses Remove from library
    Then Workshop Notes is removed from the saved list
    And Bench Notes remains selected
    And the Workshop Notes files are unchanged

  Scenario: Dismiss a bundle context menu
    Given Bench Notes is open
    When the reader opens its native context menu and dismisses it
    Then Bench Notes remains in the library
    And right-clicking All bundles does not show a generic browser menu

  Scenario: Restore and search a large saved library
    Given 100 separate local bundles are saved in the library
    And the last bundle contains a uniquely named concept
    When the reader restarts Desktop
    Then all 100 saved bundles are represented in the library
    And the reader can filter the bundle list
    And searching All bundles by the concept's word prefix finds the last bundle
    And selecting the result opens the exact indexed article

  Scenario: Search body content in a large tiled bundle
    Given a bundle exceeds the legacy snapshot limit
    And an indexed concept contains a unique phrase in its body
    When the reader enters a prefix of that phrase
    Then the matching concept appears with its source preview
    And the reader can open the exact indexed article

  Scenario: Retain registered roots when upgrading and recovering a saved library
    Given a previous release has saved eight bundle folders
    And one of those folders is unavailable
    When the reader upgrades Desktop
    Then the unavailable registration is preserved
    When the reader reconnects the folder and registers a ninth bundle
    And restarts Desktop
    Then all nine folders are restored and searchable
    And the original source files are unchanged

  Scenario: Prefer an exact article title across differently sized bundles
    Given the library contains a page with an exact matching title
    And other bundles contain the search term only in their article bodies
    When the reader searches across all bundles
    Then the exact matching title appears before the body-only results

  @OKF-I010
  Scenario: Open a bundle that contains one unreadable page
    Given a bundle has readable pages and one page that cannot be included
    When the reader adds the bundle for the first time
    Then the readable pages are available to browse
    And Desktop names the page that was left out

  @OKF-I015
  Scenario: Tell a missing folder from a bundle that could not be opened
    Given a saved bundle folder exists but its content is refused
    When the reader restarts Desktop
    Then Desktop shows the reason
    And it does not describe the folder as missing

  @OKF-I018
  Scenario: Open a repository with one marked bundle
    Given the selected folder contains one bundle with an OKF version in its root index
    When I open the repository
    Then the name, groups, links and review match opening that bundle directly
    And the selected subfolder is reported

  @OKF-I018
  Scenario: Resolve multiple bundle roots
    Given the selected folder contains several marked bundles
    Then Desktop offers a choice and automation lists the relative paths without guessing

  @OKF-I018
  Scenario: Respect the selected root and discovery boundaries
    Given a root index exists in the chosen folder
    Then it takes precedence over nested bundles
    And discovery skips links, hidden folders and dependencies
    And an incomplete search reports its limit

  Scenario: Restore a saved folder without migration prompts
    Given a saved folder has its own index and a nested marked bundle
    When Desktop starts
    Then the saved folder opens without asking about replacements
    And its registration and sharing settings remain unchanged

  Scenario: Keep authored category names
    Given a category index supplies a title or a first heading
    Then the Library and graphs use the authored label
    And the folder key still determines its color

  @local_trial @OKF-I027
  Scenario: Refresh all registered bundles
    Given several bundles are open
    And their source pages have changed
    When the reader refreshes all bundles
    Then every reachable bundle shows its current pages
    And unavailable bundles retain their registration

  @local_trial @OKF-I028
  Scenario: Check for changes after opening the saved library
    Given a saved bundle was edited while Desktop was closed
    And automatic startup checking is enabled
    When the reader opens Desktop
    Then the saved library becomes available without waiting for the check
    And the changed content becomes available after the check completes

  @local_trial @OKF-I028
  Scenario: Preserve the last readable generation
    Given a bundle has a complete saved index
    And a source page cannot be read
    When the reader refreshes the bundle
    Then the last complete content remains available
    And Desktop reports the unsuccessful refresh

  @local_trial @OKF-I031
  Scenario: List bundles alphabetically
    Given several named bundles have been added in arbitrary order
    When the reader opens the library
    Then the bundle names are alphabetically ordered
    And All bundles remains the first choice
