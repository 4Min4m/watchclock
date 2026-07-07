# Watch'Clock

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![React Native](https://img.shields.io/badge/React_Native-20232A?style=flat&logo=react&logoColor=61DAFB)](https://reactnative.dev/)
[![Expo](https://img.shields.io/badge/Expo-000020?style=flat&logo=expo&logoColor=white)](https://expo.dev/)

**Watch'Clock** is a modern, intuitive TV show tracking and discovery app that helps you keep tabs on your favorite series, discover new ones, and never miss an episode again. Built with React Native and Expo, Watch'Clock delivers a seamless experience across iOS and Android devices.

<p align="center">
  <img src="assets/screenshots/demo.gif" alt="Watch'Clock Demo" width="300"/>
</p>

## ✨ Features

### 📺 Show Tracking
- **Track your shows** - Add shows to your watchlist and mark episodes as watched
- **Progress monitoring** - Visual progress bars for each show you're following
- **Custom lists** - Create personalized collections (Watching, Plan to Watch, Completed, Dropped)

### 🔍 Discovery
- **Trending shows** - Discover what's popular right now
- **Advanced search** - Find shows by title, genre, or actor
- **Recommendations** - Get personalized suggestions based on your watch history
- **Genre filtering** - Browse shows by your favorite genres

### 📅 Episode Management
- **Episode calendar** - Never miss a premiere with upcoming episode notifications
- **Episode checklists** - Track individual episodes within seasons
- **Watch history** - View your complete viewing history

### 👤 User Experience
- **User profiles** - Customize your avatar and preferences
- **Social features** - Share your watchlist with friends
- **Statistics** - View your viewing habits and achievements
- **Dark mode** - Beautiful dark theme for night viewing

## 🚀 Quick Start

### Prerequisites
- Node.js (v16 or later)
- npm or yarn
- iOS Simulator / Android Emulator (optional)
- Expo CLI

### Installation

```bash
# Clone the repository
git clone https://github.com/yourusername/watchclock.git
cd watchclock

# Install dependencies
npm install

# Start the development server
npm start

# Run on iOS (requires iOS simulator)
npm run ios

# Run on Android (requires Android emulator)
npm run android

# Run on web
npm run web
```

### Environment Setup

Create a `.env` file in the root directory:

```env
API_KEY=your_tmdb_api_key
API_BASE_URL=https://api.themoviedb.org/3
IMAGE_BASE_URL=https://image.tmdb.org/t/p
```

## 🛠️ Tech Stack

- **Framework**: React Native with Expo
- **Navigation**: React Navigation v6
- **State Management**: Redux Toolkit + RTK Query
- **Styling**: TailwindCSS (NativeWind)
- **Backend**: Firebase (Authentication + Firestore)
- **API**: The Movie Database (TMDB) API
- **Animations**: React Native Reanimated
- **Forms**: React Hook Form
- **Notifications**: Expo Notifications
- **Icons**: React Native Vector Icons

## 📁 Project Structure

```
watchclock/
├── src/
│   ├── api/                 # API integration layer
│   │   ├── tmdb/           # TMDB API services
│   │   └── firebase/       # Firebase services
│   ├── components/          # Reusable UI components
│   │   ├── common/         # Shared components
│   │   ├── show/           # Show-related components
│   │   └── user/           # User-related components
│   ├── screens/             # Main application screens
│   │   ├── Home/           
│   │   ├── Search/         
│   │   ├── Watchlist/      
│   │   └── Profile/        
│   ├── navigation/          # Navigation configuration
│   ├── store/              # Redux store and slices
│   ├── hooks/              # Custom React hooks
│   ├── utils/              # Utility functions
│   └── constants/          # App constants
├── assets/                 # Images, fonts, and icons
├── .env.example            # Environment variables example
├── app.json               # Expo configuration
└── package.json
```

## 🎯 Key Features Implementation

### Show Management
```javascript
// Example: Adding a show to watchlist
import { useAddShowToWatchlist } from '@/hooks/useWatchlist';

const { addShow, isLoading } = useAddShowToWatchlist();

const handleAddShow = async (show) => {
  await addShow({
    id: show.id,
    title: show.name,
    poster: show.poster_path,
    status: 'watching',
    episodes: show.episodes
  });
};
```

### Episode Tracking
```javascript
// Example: Mark episode as watched
import { useEpisodeTracker } from '@/hooks/useEpisodeTracker';

const { toggleEpisodeWatched } = useEpisodeTracker();

const handleEpisodeToggle = (episode) => {
  toggleEpisodeWatched({
    showId: show.id,
    seasonNumber: episode.season,
    episodeNumber: episode.number
  });
};
```

## 🔧 Configuration

### App Settings
- **Theme**: Toggle between light/dark mode
- **Notifications**: Customize reminder settings
- **Data usage**: Configure sync preferences
- **Language**: Multi-language support (English, Spanish, French)

### API Configuration
Watch'Clock uses the TMDB API. Get your API key from [TMDB](https://www.themoviedb.org/signup).

## 🧪 Testing

```bash
# Run unit tests
npm test

# Run integration tests
npm run test:integration

# Run e2e tests
npm run test:e2e

# Generate coverage report
npm run test:coverage
```

## 📱 Screenshots

<p align="center">
  <img src="assets/screenshots/home.png" alt="Home Screen" width="200"/>
  <img src="assets/screenshots/show-detail.png" alt="Show Detail" width="200"/>
  <img src="assets/screenshots/watchlist.png" alt="Watchlist" width="200"/>
  <img src="assets/screenshots/calendar.png" alt="Calendar" width="200"/>
</p>

## 🚦 Roadmap

- [ ] **v1.0.0** - Initial release with core features
- [ ] **v1.1.0** - Social features (friends, sharing)
- [ ] **v1.2.0** - Watch parties and synchronized viewing
- [ ] **v2.0.0** - Advanced analytics and insights

## 🤝 Contributing

We welcome contributions! Please see our [Contributing Guidelines](CONTRIBUTING.md) for details.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- [TMDB](https://www.themoviedb.org/) for providing the movie database API
- All our amazing contributors and beta testers
- React Native community for the incredible ecosystem

## 📞 Support

- 📧 Email: support@watchclock.app
- 🐦 Twitter: [@WatchClockApp](https://twitter.com/watchclockapp)
- 💬 Discord: [Join our community](https://discord.gg/watchclock)

---

<p align="center">
  Made with ❤️ by the Watch'Clock Team
</p>