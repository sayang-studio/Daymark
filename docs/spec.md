# Daymark

## Overview

Daymark is a self-hosted, customizable countdown and event presentation platform.

The idea is to create beautiful, immersive countdowns for things worth looking forward to: holidays, birthdays, weddings, anniversaries, milestones, special occasions, trips, or any other future event.

Rather than displaying countdowns as small widgets or cards, Daymark presents them as a collection of full-screen visual experiences.

Users can organize their countdowns into **decks**, where each deck contains one or more events. A deck can be presented as a vertically navigable, full-screen slideshow, with each event having its own background imagery, typography, content, and countdown.

The visual experience should be a central part of the product. It should feel polished, modern, immersive, and personal rather than like a traditional countdown utility.

See `legacy.html` for the existing static implementation and as a reference for the intended presentation experience. The existing implementation is a visual starting point, not an architectural constraint. It should be rewritten into a proper, maintainable application.

## Core Concepts

### 1. Users and Authentication

Daymark must support different authentication and deployment configurations.

- Support creating and managing multiple user accounts.
- Support a single-user mode with a fixed owner account and no registration.
- Allow the administrator to configure whether new users can register.
- Users must authenticate to access their management panel.
- Users can only manage their own decks and the decks shared with them, unless explicitly granted administrative permissions.
- The owner of a deck must always be able to access and edit it, regardless of its public visibility or password protection.

Authentication and user management should be configurable rather than hardcoded into a particular deployment model.

### 2. Decks

A deck is a collection of countdown events presented together.

Users should be able to:

- Create, edit and delete decks.
- Create 1..n decks.
- Give each deck a name and optional description.
- Customize its presentation and appearance.
- Reorder decks.
- Duplicate existing decks.
- Preview a deck before sharing or presenting it.
- Enable or disable a deck without deleting it.

Each deck should have its own configurable visibility and access settings.

#### Deck visibility and access

Each deck must support:

- **Dashboard visibility:** Whether the deck appears in the owner's dashboard.
- **Public accessibility:** Whether the deck can be accessed through its URL.
- **Password protection:** Optionally require a password before displaying the deck.
- **Shareable URL:** A unique URL for accessing the deck.
- **Short URL:** Optionally generate a shorter, more convenient URL, instead of an GUID or what the system would normally generate.
- **QR code:** Generate a QR code pointing to the deck's URL.

Hiding a deck from the dashboard must not make it inaccessible to its owner or delete it.

Password protection should apply to public visitors without preventing the owner from accessing and editing the deck through the authenticated management panel.

### 3. Events / Countdowns

Each deck can contain 1..n events.

Users should be able to:

- Create, edit, delete and duplicate events.
- Reorder events within a deck.
- Configure a target date and time.
- Specify the appropriate timezone for the event.
- Add a headline and optional subtitle/eyebrow text.
- Configure a custom message displayed when the countdown reaches zero.
- Optionally configure a route between locations, such as a flight from one airport to another.
- Choose whether an event is displayed or hidden within its deck.

Each event should have its own presentation settings and imagery.

#### Countdown behavior

The countdown should display:

- Days
- Hours
- Minutes
- Seconds

The countdown must update in real time.

When the target date is reached, the countdown should transition into its configured arrival state. This could be a custom message, celebration, or another visual state.

Past events should remain part of the deck unless explicitly removed.

## 4. Images and Backgrounds

Images are an important part of the Daymark experience.

Each event should support one or more background images, with the option of automatically transitioning between them.

The application should support configurable image sources.

Depending on the deployment configuration, administrators should be able to enable or disable:

- **Image uploads:** Users can upload their own images.
- **Predefined images:** Users can choose from a collection of images provided by the administrator.
- **External images:** Users can provide URLs to externally hosted images.
- **Custom image collections:** Administrators can manage predefined image libraries or categories.

The image configuration should be flexible enough to support different hosting scenarios. For example, a self-hosted installation might disable uploads and only allow predefined images or external URLs.

Image management should include:

- Multiple images per event.
- Image ordering.
- Image removal and replacement.
- Background image previews.
- Appropriate image handling and optimization.
- Automatic slideshow transitions.
- Fallback backgrounds when no image is configured.

Background images should use appropriate cropping and positioning to work across desktop and mobile screen sizes.

## 5. Presentation Experience

This is the most important part of Daymark.

A deck should be viewable as an immersive, full-screen presentation.

The presentation should take inspiration from `legacy.html`, while allowing for future customization and additional layouts.

### Navigation

- Vertically scrollable full-screen event sections.
- Smooth transitions between events.
- Scroll snapping so each event occupies the full viewport.
- Navigation indicators showing the current position in the deck.
- Ability to jump directly to a specific event.
- Keyboard navigation where appropriate.
- Touch-friendly navigation on mobile devices.
- Responsive layouts for desktop, tablet and mobile.

### Event presentation

Each event should support:

- Full-screen background imagery.
- Optional automatic background image slideshow.
- Subtle image animations, such as Ken Burns effects.
- Readable text overlays with appropriate contrast.
- Customizable typography and colors.
- Headline and subtitle.
- Live countdown.
- Optional travel route visualization.
- Custom arrival state.

The presentation should feel cinematic and elegant, with smooth transitions and subtle animations rather than excessive visual effects.

### Initial presentation position

When opening a deck, the presentation should automatically position itself at the next upcoming event.

If all events have passed, it should start at the most recent event.

Events should normally be presented in chronological order, with the ability to manually override their ordering if needed.

## 6. Dashboard and Management Panel

Authenticated users should have access to a management panel.

The dashboard should provide an overview of their created decks.

It should be easy to:

- Create a new deck.
- Open an existing deck for editing.
- Preview a deck.
- Duplicate or delete a deck.
- Manage deck visibility and access.
- Copy a deck's public URL.
- Generate or view its QR code.
- See how many events each deck contains.

The dashboard should be clean and intuitive, with visual previews or thumbnails where appropriate.

### Deck editor

The deck editor should make it easy to manage events within a deck.

It should support:

- Adding and removing events.
- Editing event details.
- Reordering events using drag and drop.
- Managing event images.
- Previewing individual events.
- Previewing the entire deck.
- Accessing deck-level settings.

Creating and managing countdowns should not require editing JSON, HTML, CSS, or configuration files.

## 7. Self-hosting and Deployment

Daymark must be designed to support self-hosting from the beginning.

The application should be deployable using Docker and Docker Compose.

Requirements:

- Provide a Docker image.
- Provide a Docker Compose configuration.
- Persist application data across container restarts and upgrades.
- Persist uploaded images and other user-generated files to S3-compatible storage. For self-hosted deployments, could use MinIO.
- Support configurable environment variables.
- Support configurable application URLs and ports.
- Include documentation for installation, configuration, upgrades and backups.
- Avoid unnecessary dependencies on external services.

The application should work as a standalone self-hosted installation without requiring any external SaaS services.

External services, such as image providers, may be supported as optional integrations.

## 8. Configuration

Administrators should be able to configure the application according to their deployment needs.

Configuration should cover:

- Single-user or multi-user mode.
- User registration.
- Authentication settings.
- Image upload availability.
- Predefined image availability.
- External image URL availability.
- Default presentation settings.
- Application URL and sharing behavior.
- Storage configuration.

Where possible, configuration should be available through environment variables and/or the management panel.

The application should have sensible defaults that make a fresh installation easy to get started with.

## 9. Technical and Architectural Expectations

The application should be built as a proper, maintainable web application rather than an extension of the existing static implementation.

Important considerations:

- Separate the management interface from the public presentation experience.
- Keep the presentation engine independent of the management interface.
- Use a persistent data store for users, decks, events and settings.
- Keep image storage separate from the core application logic.
- Ensure countdown calculations are timezone-aware and accurate.
- Design the application so that additional presentation layouts and themes can be added later.
- Make the application responsive and mobile-first.
- Ensure public decks can be rendered without requiring an authenticated session.
- Avoid unnecessary architectural complexity.

The data model and application architecture should make it possible to export and import decks, including their associated configuration.

## 10. Design Direction

Daymark should feel like a polished, modern product.

The design should prioritize:

- Beautiful full-screen photography.
- Elegant typography.
- Strong visual hierarchy.
- Subtle animations and transitions.
- Thoughtful use of gradients and overlays.
- Consistent spacing and alignment.
- Excellent mobile presentation.
- A clean and functional management interface.

The presentation experience and management interface serve different purposes and should have distinct visual treatments.

The presentation should be immersive and expressive. The management interface should be practical, minimal and intuitive.

Avoid the typical appearance of generic admin dashboards and basic countdown widgets.

## 11. Future Possibilities

The architecture should leave room for future functionality without requiring it in the initial implementation.

Potential additions include:

- Additional presentation layouts.
- Theme and template libraries.
- Video backgrounds.
- Recurring events.
- Countdown widgets that can be embedded on external websites.
- Sharing individual events instead of entire decks.
- Publicly discoverable decks.
- Deck collaboration and shared ownership.
- Importing and exporting complete decks.
- API access.
- Optional integrations with external image libraries.

These features should not unnecessarily complicate the initial implementation.

## Overall Goal

Build Daymark as a self-hostable, visually beautiful countdown platform that makes it enjoyable to create and present collections of upcoming events.

The core experience should be simple:

1. Create a deck.
2. Add events.
3. Customize each event with images, text and a target date.
4. Preview the deck.
5. Share it through a URL or QR code.
6. Enjoy watching the countdowns.

The result should feel less like a countdown application and more like a personal collection of things worth looking forward to.
